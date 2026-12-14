// Baked skin maps for the hand, in the UVs `unwrap` lays out, plus a small atlas for the nails.
//
// Every texel is a point on the surface: its normal is the mesh's (from the distance field at the
// vertices) bent by a detail height field of the palm's flexion creases, the finger creases, the
// wrinkles over the knuckles and fine skin texture. The field's own normal at the texel is left
// out: the nail folds are finer than the mesh, and there it only draws the mesh's facets. Colour, roughness, occlusion and the skin shader's shape and zone maps are worked
// out from the same position, so they line up exactly.
//
//   albedo   sRGB base colour: flushed at the fingertip pads, knuckles and nail folds, yellower on
//            the palm's pads, blue-green just over the veins, darker and redder in the creases
//   normal   tangent space, +Y up (glTF), in exactly the frame the renderer derives from the UVs
//   orm      red ambient occlusion, green roughness (matte creases and palm, smoother knuckles
//            and fingertips)
//   shape    `skin.shape`: red thickness (of 40 mm), green curvature, blue scatter, alpha pores
//   zones    `skin.zones`: red the oilier fingertip pads, alpha thin flesh that glows when backlit
//
// The nails get a box of the same maps (`flat.reserved`): a soft lunula, the pink bed seen through
// the plate and a thin whitish free edge, with their roughness.
import type { V3 } from "../../model/vec.ts";
import type { NailMesh } from "./nails.ts";
import type { HandShape } from "./shape.ts";
import { backMid, nailMask, polyDist, sstep } from "./shape.ts";
import { type DigitName, handCoords, sectionAt } from "./skeleton.ts";
import type { Unwrapped } from "./uv.ts";

export interface MapImage {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, rows top to bottom. */
  data: Uint8Array;
}

export interface HandMaps {
  albedo: MapImage;
  normal: MapImage;
  orm: MapImage;
  shape: MapImage;
  zones: MapImage;
}

export interface BakeOptions {
  size: number;
  seed: number;
  nailColumns: number;
}

/** Flesh thickness `shape` red holds as 1, mm (pair it with `skin.thickness`). */
export const SHAPE_THICKNESS = 40;

// --- noise -----------------------------------------------------------------------------------

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c = (i: number, j: number, k: number) => hash3(xi + i, yi + j, zi + k, seed);
  const x00 = c(0, 0, 0) + (c(1, 0, 0) - c(0, 0, 0)) * ux;
  const x10 = c(0, 1, 0) + (c(1, 1, 0) - c(0, 1, 0)) * ux;
  const x01 = c(0, 0, 1) + (c(1, 0, 1) - c(0, 0, 1)) * ux;
  const x11 = c(0, 1, 1) + (c(1, 1, 1) - c(0, 1, 1)) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return (y0 + (y1 - y0) * uz) * 2 - 1;
}

/** Gradient noise, -1 .. 1: unlike `noise3` its features follow no lattice, so it can carry visible
 * colour without drawing squares. */
function gnoise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const g = (i: number, j: number, k: number) => {
    const h = hash3(xi + i, yi + j, zi + k, seed);
    const t = h * 6.283185307;
    const c = hash3(xi + i, yi + j, zi + k, seed + 7) * 2 - 1;
    const r = Math.sqrt(1 - c * c);
    return Math.cos(t) * r * (fx - i) + Math.sin(t) * r * (fy - j) + c * (fz - k);
  };
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const x00 = g(0, 0, 0) + (g(1, 0, 0) - g(0, 0, 0)) * ux;
  const x10 = g(0, 1, 0) + (g(1, 1, 0) - g(0, 1, 0)) * ux;
  const x01 = g(0, 0, 1) + (g(1, 0, 1) - g(0, 0, 1)) * ux;
  const x11 = g(0, 1, 1) + (g(1, 1, 1) - g(0, 1, 1)) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return Math.max(-1, Math.min(1, (y0 + (y1 - y0) * uz) * 1.6));
}

/** Octaves of `gnoise3`, each turned off the axes of the last so no direction lines up. */
function gfbm(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < octaves; i++) {
    s += a * gnoise3(x, y, z, seed + i * 17);
    a *= 0.5;
    const nx = 0.36 * x - 0.8 * y + 0.48 * z;
    const ny = 0.48 * x + 0.6 * y + 0.64 * z;
    const nz = -0.8 * x + 0.6 * z;
    x = nx * 2.03 + 11.3;
    y = ny * 2.03 + 5.7;
    z = nz * 2.03 + 3.1;
  }
  return s;
}

// --- colour ----------------------------------------------------------------------------------

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
type RGB = [number, number, number];
const L = (r: number, g: number, b: number): RGB => [lin(r), lin(g), lin(b)];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const DORSAL = L(0.8, 0.585, 0.49);
const PALM = L(0.87, 0.655, 0.575);
const FLUSH = L(0.86, 0.46, 0.41);
const VEIN = L(0.38, 0.48, 0.5);
const CREASE = L(0.62, 0.36, 0.3);
const KERATIN = L(0.88, 0.71, 0.53);

// --- where things are ------------------------------------------------------------------------

interface Chain {
  name: DigitName;
  pts: V3[];
  at: number[];
  stations: number[];
  sections: { t: number; across: number; back: number; palm: number }[];
  lengths: number[];
  /** Bone frames (across, back) of each segment from the metacarpal on. */
  v: V3[];
  w: V3[];
}

interface Hit {
  digit: number;
  t: number;
  /** Mm across the bone and out of its back, from its axis. */
  v: number;
  w: number;
  d: number;
}

function chainsOf(shape: HandShape): Chain[] {
  return (["thumb", "index", "middle", "ring", "pinky"] as DigitName[]).map((name) => {
    const dg = shape.skeleton.digits[name];
    const pts = dg.joints.map((p) => [p[0] * 1000, p[1] * 1000, p[2] * 1000] as V3);
    const at = [dg.bones[0].t0];
    for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    return { name, pts, at, stations: dg.stations, sections: dg.sections, lengths: dg.bones.map((b) => b.length * 1000), v: dg.bones.map((b) => b.v), w: dg.bones.map((b) => b.w) };
  });
}

function locate(chains: Chain[], x: number, y: number, z: number): Hit {
  let best: Hit = { digit: -1, t: 0, v: 0, w: 0, d: Infinity };
  chains.forEach((c, di) => {
    for (let i = 0; i + 1 < c.pts.length; i++) {
      const a = c.pts[i];
      const b = c.pts[i + 1];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const ez = b[2] - a[2];
      const l2 = ex * ex + ey * ey + ez * ez;
      let t = ((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = x - a[0] - ex * t;
      const qy = y - a[1] - ey * t;
      const qz = z - a[2] - ez * t;
      const d = Math.hypot(qx, qy, qz);
      if (d < best.d) {
        const v = c.v[i];
        const w = c.w[i];
        best = { digit: di, t: c.at[i] + (c.at[i + 1] - c.at[i]) * t, v: qx * v[0] + qy * v[1] + qz * v[2], w: qx * w[0] + qy * w[1] + qz * w[2], d };
      }
    }
  });
  return best;
}

// Palm lines in hand mm (along, across): the distal transverse ("heart"), proximal transverse
// ("head") and thenar ("life") creases, then shallower minor ones.
const PALM_LINES: Crease[] = [
  { pts: [[66, 47], [69, 36], [71.5, 24], [73, 13], [75, 4], [78.5, -4], [83, -9]], depth: 0.32, width: 0.55, tone: 1 },
  { pts: [[72, -25], [68, -17], [63, -6], [58.5, 6], [55, 18], [52.5, 30], [51.5, 37]], depth: 0.29, width: 0.55, tone: 1 },
  // Around the ball of the thumb the skin folds over a soft pad: a faint line, never a gouge.
  { pts: [[73, -25], [66, -24], [56, -21], [46, -17.5], [36, -14], [26, -10.5], [17, -7]], depth: 0.12, width: 0.55, tone: 0.7 },
  { pts: [[40, 4], [50, 6], [60, 7.5], [70, 8.5]], depth: 0.1, width: 0.4 },
  { pts: [[52, 30], [46, 34], [38, 38]], depth: 0.07, width: 0.4 },
  { pts: [[34, 20], [42, 26], [48, 31]], depth: 0.06, width: 0.4 },
];

function wander(pts: [number, number][], seed: number, amp = 0.6): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [s0, a0] = pts[i];
    const [s1, a1] = pts[i + 1];
    const steps = Math.max(2, Math.ceil(Math.hypot(s1 - s0, a1 - a0) / 1.5));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const s = s0 + (s1 - s0) * t;
      const a = a0 + (a1 - a0) * t;
      out.push([s + noise3(s * 0.4, a * 0.4, seed, 91) * amp * 0.5, a + noise3(s * 0.31, a * 0.31, seed, 37) * amp]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Creases show mostly as colour; their relief is this share of their nominal `depth`, so a raking
 * light draws a soft line instead of a cut with lit lips. */
const RELIEF = 0.3;

/** A crease: a soft groove `width` wide (mm), with no shoulders to catch the light. */
const groove = (d: number, width: number, depth: number): number => {
  const x = d / width;
  return -depth * RELIEF * Math.exp(-x * x);
};

/** A main palm line: a narrow line down the middle of a broad, shallow valley. */
const bevel = (d: number, width: number, depth: number): number => {
  const x = d / width;
  return -depth * RELIEF * (0.55 * Math.exp(-x * x) + 0.45 * Math.exp(-((x / 3.2) ** 2)));
};

/** `tone` marks a main line and sets how strongly it colours the skin (minor lines by their depth). */
type Crease = { pts: [number, number][]; depth: number; width: number; tone?: number };

interface Ctx {
  palmar: number;
  dorsal: number;
  seed: number;
}

class Detail {
  readonly palmLines: (Crease & { box: number[] })[];
  readonly minor: (Crease & { box: number[] })[];
  readonly chains: Chain[];
  constructor(chains: Chain[], seed: number) {
    this.chains = chains;
    const boxed = (l: Crease) => {
      const b = [Infinity, -Infinity, Infinity, -Infinity];
      for (const [s, a] of l.pts) {
        b[0] = Math.min(b[0], s - 4);
        b[1] = Math.max(b[1], s + 4);
        b[2] = Math.min(b[2], a - 4);
        b[3] = Math.max(b[3], a + 4);
      }
      return { ...l, box: b };
    };
    this.palmLines = PALM_LINES.map((l, i) => boxed({ ...l, pts: wander(l.pts, seed + i) }));
    // Three scales below the main lines: branches leaving them at a slant, twigs off the branches,
    // and a scatter of short shallow creases between.
    const minor: Crease[] = [];
    const branch = (from: [number, number][], n: number, salt: number, depth: number, len: number, out: Crease[]) => {
      for (let i = 0; i < n; i++) {
        const h = (k: number) => hash3(i, k, salt, seed);
        const at = Math.min(from.length - 2, Math.floor((0.1 + 0.8 * h(1)) * (from.length - 1)));
        const [s0, a0] = from[at];
        const [s1, a1] = from[at + 1];
        const dir = Math.atan2(a1 - a0, s1 - s0);
        const ang = dir + (h(2) < 0.5 ? -1 : 1) * (0.45 + 0.6 * h(3));
        const l = len * (0.55 + 0.8 * h(4));
        const mid: [number, number] = [s0 + Math.cos(ang) * l * 0.5 + (h(5) - 0.5) * 1.2, a0 + Math.sin(ang) * l * 0.5 + (h(6) - 0.5) * 1.2];
        const end: [number, number] = [s0 + Math.cos(ang + (h(7) - 0.5) * 0.5) * l, a0 + Math.sin(ang + (h(7) - 0.5) * 0.5) * l];
        out.push({ pts: wander([[s0, a0], mid, end], seed * 3 + salt + i, 0.35), depth: depth * (0.6 + 0.6 * h(8)), width: 0.45 + 0.15 * h(9) });
      }
    };
    const branches: Crease[] = [];
    this.palmLines.forEach((l, i) => branch(l.pts, 7, 100 + i, 0.06, 8, branches));
    PALM_LINES.slice(3).forEach((l, i) => branch(l.pts, 2, 120 + i, 0.045, 5, branches));
    const twigs: Crease[] = [];
    branches.forEach((b, i) => branch(b.pts, 2, 200 + i, 0.02, 3.2, twigs));
    minor.push(...branches, ...twigs);
    for (let i = 0; i < 150; i++) {
      const s = 22 + hash3(i, 1, 0, seed) * 60;
      const a = -24 + hash3(i, 2, 0, seed) * 66;
      const ang = (hash3(i, 3, 0, seed) - 0.5) * 3.1;
      const len = 1.6 + hash3(i, 4, 0, seed) * 3.4;
      minor.push({ pts: wander([[s, a], [s + Math.cos(ang) * len, a + Math.sin(ang) * len]], seed * 7 + i, 0.25), depth: 0.01 + hash3(i, 5, 0, seed) * 0.012, width: 0.28 });
    }
    this.minor = minor.map(boxed);
  }

  /** Detail height (mm, out of the skin) at a point (mm), and how much of it is crease (0..1). */
  height(x: number, y: number, z: number, c: Ctx, out: { crease: number; knuckle: number }): number {
    const [s, a] = handCoords([x / 1000, y / 1000, z / 1000]);
    const hit = locate(this.chains, x, y, z);
    const ch = hit.digit >= 0 ? this.chains[hit.digit] : undefined;
    let h = 0;
    let crease = 0;
    let knuckle = 0;
    const thumb = hit.digit === 0;
    // On a finger (past its knuckle) or on the palm.
    const onDigit = ch ? sstep(thumb ? -14 : 2, thumb ? -6 : 9, hit.t) : 0;
    const palmArea = 1 - onDigit;
    if (c.palmar > 0 && palmArea > 0 && s > -5) {
      for (const lines of [this.palmLines, this.minor])
        for (const l of lines) {
          if (s < l.box[0] || s > l.box[1] || a < l.box[2] || a > l.box[3]) continue;
          const pd = polyDist(l.pts, s, a);
          const main = l.tone !== undefined;
          if (pd.d > Math.max(l.width * 4, main ? 9 : 0)) continue;
          const ends = sstep(0, 0.1, pd.f) * (1 - sstep(0.82, 1, pd.f));
          const vary = 0.55 + 0.45 * noise3(pd.f * 9, l.depth * 50, 3, c.seed + 41);
          // Branches thin out toward their far end.
          const taper = main ? 1 : 1 - 0.6 * pd.f;
          const g = main ? bevel(pd.d, l.width * (0.8 + 0.4 * vary), l.depth * vary) * ends : groove(pd.d, l.width * taper, l.depth * vary * taper) * ends;
          h += g * c.palmar * palmArea;
          crease = Math.max(crease, Math.exp(-((pd.d / l.width) ** 2)) * ends * vary * (l.tone ?? Math.min(1, l.depth / 0.3) * 0.7) * taper * c.palmar * palmArea);
        }
      // Bracelet creases across the wrist.
      for (const [s0, depth] of [
        [7, 0.04],
        [13, 0.025],
        [-1, 0.015],
      ] as const) {
        const line = s0 + 0.0035 * a * a + noise3(a * 0.15, s0, c.seed, 5) * 0.8;
        const broken = sstep(-0.35, 0.15, noise3(a * 0.12, s0 * 3, 1, c.seed + 43));
        const g = groove(s - line, 0.6, depth * broken) * (1 - sstep(14, 30, Math.abs(a - 2)));
        h += g * c.palmar;
        crease = Math.max(crease, Math.exp(-(((s - line) / 0.6) ** 2)) * broken * (depth / 0.3) * 0.6 * c.palmar);
      }
    }
    if (ch) {
      const r = sectionAt(ch.sections, hit.t)[0];
      const lat = hit.v / r;
      const st = ch.stations;
      // Palm side: the flexion creases at each joint.
      if (c.palmar > 0 && onDigit > 0) {
        const dj = hit.digit * 13.7;
        const creases: [number, number, number][] = thumb
          ? [
              [1.2, 0.22, 1.5],
              [st[1] - 0.4, 0.21, 1.3],
            ]
          : [
              [st[1] * 0.3, 0.22, 1.6 + 0.5 * hash3(hit.digit, 1, 9, c.seed)],
              [st[1] - 0.5, 0.21, 1.3 + 0.5 * hash3(hit.digit, 2, 9, c.seed)],
              [st[2] - 0.5, 0.15, 0],
            ];
        for (const [t0, depth, gap] of creases) {
          const centre = t0 + 0.8 * lat * lat + noise3(lat * 2.2, t0 + dj, c.seed, 11) * 0.35;
          const lines = gap ? [-gap / 2, gap / 2] : [0];
          lines.forEach((off, li) => {
            const d = hit.t - (centre + off + noise3(lat * 3.1, li + dj, c.seed, 17) * 0.2);
            if (Math.abs(d) > 3) return;
            const along = 0.45 + 0.55 * sstep(-0.6, 0.4, noise3(lat * 2.7, t0 + li * 5 + dj, c.seed, 19));
            const fade = (1 - sstep(0.45, 0.95, Math.abs(lat))) * along;
            const wd = gap ? 0.34 : 0.3;
            h += groove(d, wd, depth * (li ? 0.8 : 1)) * c.palmar * fade * onDigit;
            crease = Math.max(crease, Math.exp(-((d / wd) ** 2)) * fade * 0.8 * c.palmar);
          });
        }
      }
      // Back: wrinkles over the knuckles, arcing around each joint.
      if (c.dorsal > 0) {
        // (joint, count, gap, depth, bow): faint lines behind the knuckle, whose skin stretches smooth
        // in a fist, and stacked elliptical folds over the finger joints.
        const sets: [number, number, number, number, number][] = thumb
          ? [
              [-2, 2, 1.4, 0.025, 0.9],
              [st[1], 4, 0.95, 0.13, 1.5],
            ]
          : [
              [-3, 2, 1.6, 0.022, 0.9],
              [st[1], 5, 1.0, 0.15, 1.6],
              [st[2], 4, 0.78, 0.11, 1.4],
            ];
        for (const [tj, count, gap, depth, bow] of sets) {
          const local = hit.t - tj;
          if (Math.abs(local) > gap * (count / 2 + 1.5)) continue;
          const fade = 1 - sstep(0.55, 0.95, Math.abs(lat));
          knuckle = Math.max(knuckle, Math.exp(-((local / (gap * count * 0.6)) ** 2)) * fade * c.dorsal * (depth / 0.15));
          for (let k = 0; k < count; k++) {
            const off = (k - (count - 1) / 2) * gap + noise3(k, tj, c.seed, 23) * gap * 0.25;
            // Arcs bow toward the joint at the sides.
            // Ellipses around the joint: each fold bows toward it at the sides.
            const e = Math.min(1, lat * lat);
            const line = off * (1 - 0.35 * e) - Math.sign(off || 1) * bow * (1 - Math.sqrt(1 - 0.96 * e)) + noise3(lat * 2.5, k + tj, c.seed, 29) * 0.16;
            const d = local - line;
            const weight = 1 - Math.abs(off) / (gap * (count / 2 + 1));
            // A fold: a crease with the skin between it and the next rolled up into a soft lip.
            const lip = Math.exp(-(((d + Math.sign(off || 1) * 0.42) / 0.36) ** 2)) * 0.3 * RELIEF;
            h += (groove(d, 0.26, depth * Math.max(0, weight)) + lip * depth * Math.max(0, weight)) * fade * c.dorsal;
          }
        }
      }
    }
    // Fine texture: a cross-hatch of shallow lines on the back, a softer crinkle on the palm.
    if (c.dorsal > 0) {
      let u1: number;
      let u2: number;
      if (ch && onDigit > 0.5) {
        u1 = hit.t * 0.77 + hit.v * 0.64;
        u2 = hit.t * 0.77 - hit.v * 0.64;
      } else {
        u1 = s * 0.77 + a * 0.64;
        u2 = s * 0.77 - a * 0.64;
      }
      const wob = gnoise3(x * 0.6, y * 0.6, z * 0.6, c.seed + 3) * 0.35;
      const f1 = Math.abs(((u1 / 0.95 + wob) % 1 + 1) % 1 - 0.5) * 2;
      const f2 = Math.abs(((u2 / 0.95 - wob) % 1 + 1) % 1 - 0.5) * 2;
      // Fading in and out along each run so the lattice reads as skin, not scales; never cut off
      // sharply, or a raking light picks out the patches.
      const m1 = 0.5 + 0.5 * gnoise3(u1 * 0.8, u2 * 0.3, z * 0.3, c.seed + 11);
      const m2 = 0.5 + 0.5 * gnoise3(u1 * 0.3, u2 * 0.8, z * 0.3, c.seed + 13);
      const hatch = Math.exp(-(((1 - f1) / 0.22) ** 2)) * m1 + Math.exp(-(((1 - f2) / 0.22) ** 2)) * m2;
      h -= 0.0024 * hatch * c.dorsal * (0.6 + 0.4 * gnoise3(x * 0.2, y * 0.2, z * 0.2, c.seed + 5));
    }
    if (c.palmar > 0) h += 0.007 * (Math.abs(gnoise3(x * 0.75, y * 0.75, z * 0.75, c.seed + 9)) - 0.35) * c.palmar;
    out.crease = Math.min(1, crease);
    out.knuckle = Math.min(1, knuckle);
    return h;
  }
}

// --- baking ----------------------------------------------------------------------------------

function image(size: number, h = size): MapImage {
  return { width: size, height: h, data: new Uint8Array(size * h * 4) };
}

/**
 * Fill every empty texel with its nearest painted one (breadth first), so neither filtering nor any
 * mip level pulls in colour from outside the charts.
 */
function fillOut(imgs: MapImage[], mask: Uint8Array): void {
  const { width: w, height: h } = imgs[0];
  const from = new Int32Array(w * h).fill(-1);
  let queue = new Int32Array(w * h);
  let n = 0;
  for (let i = 0; i < w * h; i++)
    if (mask[i]) {
      from[i] = i;
      queue[n++] = i;
    }
  while (n) {
    const next = new Int32Array(w * h);
    let m = 0;
    for (let q = 0; q < n; q++) {
      const i = queue[q];
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (from[j] >= 0) continue;
          from[j] = from[i];
          next[m++] = j;
        }
    }
    queue = next;
    n = m;
  }
  for (const img of imgs) for (let i = 0; i < w * h; i++) if (!mask[i]) for (let c = 0; c < 4; c++) img.data[i * 4 + c] = img.data[from[i] * 4 + c];
}

const b8 = (x: number) => Math.max(0, Math.min(255, Math.round(x * 255)));

/** Sphere-traced ambient visibility over the hemisphere, thickness inward and curvature, per vertex. */
function perVertex(shape: HandShape, pos: Float64Array, normals: Float32Array): { ao: Float32Array; thick: Float32Array; curv: Float32Array } {
  const n = pos.length / 3;
  const ao = new Float32Array(n);
  const thick = new Float32Array(n);
  const curv = new Float32Array(n);
  const f = (x: number, y: number, z: number) => shape.mm(x, y, z);
  const dirs: V3[] = [];
  const K = 14;
  for (let i = 0; i < K; i++) {
    // Fibonacci points on the hemisphere, denser toward the pole (cosine weighted).
    const r = Math.sqrt((i + 0.5) / K);
    const phi = i * 2.399963;
    dirs.push([r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - r * r)]);
  }
  for (let v = 0; v < n; v++) {
    const p: V3 = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    const nn: V3 = [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]];
    const t1 = Math.abs(nn[0]) < 0.9 ? norm(cross(nn, [1, 0, 0])) : norm(cross(nn, [0, 1, 0]));
    const t2 = cross(nn, t1);
    let vis = 0;
    for (const d of dirs) {
      const dir: V3 = [t1[0] * d[0] + t2[0] * d[1] + nn[0] * d[2], t1[1] * d[0] + t2[1] * d[1] + nn[1] * d[2], t1[2] * d[0] + t2[2] * d[1] + nn[2] * d[2]];
      let t = 0.8;
      let hit = 40;
      for (let s = 0; s < 40 && t < 40; s++) {
        const dd = f(p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t);
        if (dd < 0.05) {
          hit = t;
          break;
        }
        t += Math.max(dd, 0.35);
      }
      vis += sstep(0, 40, hit) ** 0.7;
    }
    ao[v] = vis / K;
    // Thickness: straight in, and in four slightly tilted directions.
    let sum = 0;
    for (const [a, b] of [
      [0, 0],
      [0.35, 0],
      [-0.35, 0],
      [0, 0.35],
      [0, -0.35],
    ]) {
      const dir = norm([-nn[0] + t1[0] * a + t2[0] * b, -nn[1] + t1[1] * a + t2[1] * b, -nn[2] + t1[2] * a + t2[2] * b]);
      let t = 0.4;
      while (t < 80 && f(p[0] + dir[0] * t, p[1] + dir[1] * t, p[2] + dir[2] * t) < 0) t += 0.6;
      sum += t;
    }
    thick[v] = sum / 5;
    const e = 1.5;
    const lap = (f(p[0] + e, p[1], p[2]) + f(p[0] - e, p[1], p[2]) + f(p[0], p[1] + e, p[2]) + f(p[0], p[1] - e, p[2]) + f(p[0], p[1], p[2] + e) + f(p[0], p[1], p[2] - e) - 6 * f(p[0], p[1], p[2])) / (e * e);
    curv[v] = lap;
  }
  return { ao, thick, curv };
}

const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function bakeHandMaps(shape: HandShape, flat: Unwrapped, normals: Float32Array, nails: NailMesh, o: BakeOptions): HandMaps {
  const size = o.size;
  const chains = chainsOf(shape);
  const detail = new Detail(chains, o.seed);
  const pv = perVertex(shape, flat.pos, normals);
  const albedo = image(size);
  const normal = image(size);
  const orm = image(size);
  const shp = image(size);
  const zones = image(size);
  const mask = new Uint8Array(size * size);
  const scratch = { crease: 0, knuckle: 0 };
  const tris = flat.tris;
  const P = flat.pos;
  const UV = flat.uv;
  for (let t = 0; t < tris.length; t += 3) {
    const ia = tris[t];
    const ib = tris[t + 1];
    const ic = tris[t + 2];
    const ua = UV[ia * 2] * size;
    const va = UV[ia * 2 + 1] * size;
    const ub = UV[ib * 2] * size;
    const vb = UV[ib * 2 + 1] * size;
    const uc = UV[ic * 2] * size;
    const vc = UV[ic * 2 + 1] * size;
    const det = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (Math.abs(det) < 1e-12) continue;
    const e1: V3 = [P[ib * 3] - P[ia * 3], P[ib * 3 + 1] - P[ia * 3 + 1], P[ib * 3 + 2] - P[ia * 3 + 2]];
    const e2: V3 = [P[ic * 3] - P[ia * 3], P[ic * 3 + 1] - P[ia * 3 + 1], P[ic * 3 + 2] - P[ia * 3 + 2]];
    const du1 = ub - ua;
    const dv1 = vb - va;
    const du2 = uc - ua;
    const dv2 = vc - va;
    const inv = 1 / det;
    const face = cross(e1, e2);
    const x0 = Math.max(0, Math.floor(Math.min(ua, ub, uc) - 0.5));
    const x1 = Math.min(size - 1, Math.ceil(Math.max(ua, ub, uc) + 0.5));
    const y0 = Math.max(0, Math.floor(Math.min(va, vb, vc) - 0.5));
    const y1 = Math.min(size - 1, Math.ceil(Math.max(va, vb, vc) + 0.5));
    for (let py = y0; py <= y1; py++)
      for (let px = x0; px <= x1; px++) {
        const cx = px + 0.5;
        const cy = py + 0.5;
        const l1 = ((cx - ua) * (vc - va) - (uc - ua) * (cy - va)) * inv;
        const l2 = ((ub - ua) * (cy - va) - (cx - ua) * (vb - va)) * inv;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-4 || l1 < -1e-4 || l2 < -1e-4) continue;
        const pi = py * size + px;
        if (mask[pi]) continue;
        mask[pi] = 1;
        const x = P[ia * 3] * l0 + P[ib * 3] * l1 + P[ic * 3] * l2;
        const y = P[ia * 3 + 1] * l0 + P[ib * 3 + 1] * l1 + P[ic * 3 + 1] * l2;
        const z = P[ia * 3 + 2] * l0 + P[ib * 3 + 2] * l1 + P[ic * 3 + 2] * l2;
        let nx = normals[ia * 3] * l0 + normals[ib * 3] * l1 + normals[ic * 3] * l2;
        let ny = normals[ia * 3 + 1] * l0 + normals[ib * 3 + 1] * l1 + normals[ic * 3 + 1] * l2;
        let nz = normals[ia * 3 + 2] * l0 + normals[ib * 3 + 2] * l1 + normals[ic * 3 + 2] * l2;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        const ao = pv.ao[ia] * l0 + pv.ao[ib] * l1 + pv.ao[ic] * l2;
        const thick = pv.thick[ia] * l0 + pv.thick[ib] * l1 + pv.thick[ic] * l2;
        const curv = pv.curv[ia] * l0 + pv.curv[ib] * l1 + pv.curv[ic] * l2;
        // The frame the renderer derives from screen derivatives (no vertex tangents): the surface
        // gradients of u and of -v around the interpolated normal, sharing one scale, neither
        // normalised nor orthogonal. Encoding against exactly it decodes to exactly `m` below.
        const iN: V3 = [nx * nl, ny * nl, nz * nl];
        const sg = face[0] * iN[0] + face[1] * iN[1] + face[2] * iN[2] < 0 ? -1 : 1;
        const p2 = cross(e2, iN);
        const p1 = cross(iN, e1);
        const T: V3 = [(p2[0] * du1 + p1[0] * du2) * sg, (p2[1] * du1 + p1[1] * du2) * sg, (p2[2] * du1 + p1[2] * du2) * sg];
        const B: V3 = [-(p2[0] * dv1 + p1[0] * dv2) * sg, -(p2[1] * dv1 + p1[1] * dv2) * sg, -(p2[2] * dv1 + p1[2] * dv2) * sg];
        const kTB = 1 / Math.max(Math.hypot(...T), Math.hypot(...B), 1e-20);
        for (let i = 0; i < 3; i++) {
          T[i] *= kTB;
          B[i] *= kTB;
        }
        // Unit directions for the slope of the detail height.
        const tl = Math.hypot(...T) || 1;
        const tx = T[0] / tl;
        const ty = T[1] / tl;
        const tz = T[2] / tl;
        let bx = B[0] - tx * (B[0] * tx + B[1] * ty + B[2] * tz);
        let by = B[1] - ty * (B[0] * tx + B[1] * ty + B[2] * tz);
        let bz = B[2] - tz * (B[0] * tx + B[1] * ty + B[2] * tz);
        const bl = Math.hypot(bx, by, bz) || 1;
        bx /= bl;
        by /= bl;
        bz /= bl;
        // Which way the back of the hand is here.
        const back = shape.backAt(x, y, z);
        const facing = nx * back[0] + ny * back[1] + nz * back[2];
        const ctx: Ctx = { palmar: sstep(0.1, -0.35, facing), dorsal: sstep(-0.1, 0.35, facing), seed: o.seed };
        // Detail height and its slope along the frame.
        detail.height(x, y, z, ctx, scratch);
        const crease = scratch.crease;
        const knuckle = scratch.knuckle;
        const s = 0.07;
        const hx = (detail.height(x + tx * s, y + ty * s, z + tz * s, ctx, scratch) - detail.height(x - tx * s, y - ty * s, z - tz * s, ctx, scratch)) / (2 * s);
        const hy = (detail.height(x + bx * s, y + by * s, z + bz * s, ctx, scratch) - detail.height(x - bx * s, y - by * s, z - bz * s, ctx, scratch)) / (2 * s);
        let mx = nx - tx * hx - bx * hy;
        let my = ny - ty * hx - by * hy;
        let mz = nz - tz * hx - bz * hy;
        const ml = Math.hypot(mx, my, mz) || 1;
        mx /= ml;
        my /= ml;
        mz /= ml;
        // m = a T + b B + c N: the normal's part along N gives c, the rest a 2 by 2 solve.
        const mn = mx * nx + my * ny + mz * nz;
        const rx = mx - nx * mn;
        const ry = my - ny * mn;
        const rz = mz - nz * mn;
        const tt = T[0] * T[0] + T[1] * T[1] + T[2] * T[2];
        const bb = B[0] * B[0] + B[1] * B[1] + B[2] * B[2];
        const tb = T[0] * B[0] + T[1] * B[1] + T[2] * B[2];
        const rt = rx * T[0] + ry * T[1] + rz * T[2];
        const rb = rx * B[0] + ry * B[1] + rz * B[2];
        const g2 = tt * bb - tb * tb;
        let ox = g2 > 1e-12 ? (rt * bb - rb * tb) / g2 : 0;
        let oy = g2 > 1e-12 ? (rb * tt - rt * tb) / g2 : 0;
        let oz = Math.max(0.05, mn) / nl;
        const on = Math.hypot(ox, oy, oz);
        ox /= on;
        oy /= on;
        oz /= on;
        normal.data[pi * 4] = b8(ox * 0.5 + 0.5);
        normal.data[pi * 4 + 1] = b8(oy * 0.5 + 0.5);
        normal.data[pi * 4 + 2] = b8(oz * 0.5 + 0.5);
        normal.data[pi * 4 + 3] = 255;

        // --- colour and roughness ---
        const [hs, ha, hh] = handCoords([x / 1000, y / 1000, z / 1000]);
        const hit = locate(chains, x, y, z);
        const ch = chains[hit.digit];
        const thumb = hit.digit === 0;
        const onDigit = sstep(thumb ? -14 : 2, thumb ? -6 : 9, hit.t);
        const st = ch.stations;
        const tipT = st[st.length - 1];
        const tip = sstep(st[st.length - 2] - 2, tipT - 4, hit.t) * onDigit;
        // Fingertip pads flush most, the backs of the tips less.
        let flush = tip * (0.22 + 0.26 * ctx.palmar);
        // Knuckles: over the MCP and PIP joints most, the DIP a little.
        let knuck = 0;
        for (let j = 0; j < st.length - 1; j++) knuck += [0.2, 0.28, 0.18][j] * Math.exp(-(((hit.t - st[j]) / (j === 0 ? 6.5 : 4.8)) ** 2)) * (1 - sstep(0.5, 1, Math.abs(hit.v) / sectionAt(ch.sections, hit.t)[0]));
        flush += knuck * ctx.dorsal;
        for (let j = 0; j < st.length - 1; j++) flush += 0.1 * Math.exp(-(((hit.t - (st[j] + st[j + 1]) / 2) / 6) ** 2)) * ctx.palmar * onDigit;
        // Nail folds.
        const nail = shape.nails[hit.digit];
        const nu = (x - nail.a[0]) * nail.u[0] + (y - nail.a[1]) * nail.u[1] + (z - nail.a[2]) * nail.u[2];
        const nv = (x - nail.a[0]) * nail.v[0] + (y - nail.a[1]) * nail.v[1] + (z - nail.a[2]) * nail.v[2];
        const nw = (x - nail.a[0]) * nail.w[0] + (y - nail.a[1]) * nail.w[1] + (z - nail.a[2]) * nail.w[2];
        const nm = nailMask(nail, nu, nv);
        const nailSide = sstep(0.5, 3.5, nw);
        const fold = Math.min(1, nm.fold * 1.6 + nm.side) * nailSide;
        flush += 0.12 * fold + 0.1 * nm.inside * nailSide;
        // Palm pads (the ball of the thumb, the heel of the hand, the pads under the knuckles and on
        // each phalanx) carry thicker, yellower skin; the hollow between them stays pinker.
        const kt = shape.thumbMix(x, y, z);
        const pads = ctx.palmar * Math.min(1, (1 - onDigit) * (0.8 * kt + 0.75 * sstep(20, 38, ha) * sstep(22, 40, hs) + 0.7 * sstep(70, 80, hs)) + onDigit * 0.45 * (1 - tip));
        flush += ctx.palmar * (1 - onDigit) * 0.12 * (1 - pads);
        flush = Math.min(0.75, flush);
        let col = mix(DORSAL, PALM, ctx.palmar);
        // Low and mid frequency mottling, and a slight red-yellow drift.
        const m1 = gfbm(x / 14, y / 14, z / 14, o.seed + 31);
        const m2 = gfbm(x / 4, y / 4, z / 4, o.seed + 47, 3);
        const m3 = gfbm(x / 1.6, y / 1.6, z / 1.6, o.seed + 53, 2);
        const hue = gfbm(x / 22, y / 22, z / 22, o.seed + 59, 3);
        // Soft capillary redness, a little stronger on the palm.
        const blotch = Math.max(0, gfbm(x / 9, y / 9, z / 9, o.seed + 61, 3)) * (0.04 + 0.06 * ctx.palmar);
        col = mix(col, FLUSH, Math.max(0, flush + m1 * 0.06 + blotch));
        col = mix(col, KERATIN, pads * (0.2 + 0.04 * m2));
        const bright = 1 + m1 * 0.05 + m2 * 0.02 + m3 * 0.008;
        col = [col[0] * bright * (1 + hue * 0.05), col[1] * bright * (1 - hue * 0.02), col[2] * bright * (1 - hue * 0.05)];
        // Veins tint the skin blue-green only along their own course.
        let vein = 0;
        if (ctx.dorsal > 0 && hs < 92) vein = shape.veinAt(hs, ha) * sstep(1, 9, hh - backMid(hs, ha)) * ctx.dorsal;
        col = mix(col, VEIN, vein * 0.12);
        // Creases warmer and a little darker (never grey); the wrinkled knuckle skin a touch darker.
        col = mix(col, CREASE, Math.min(1, crease * 0.5));
        const dk = 1 - crease * 0.09 - knuckle * 0.04;
        col = [col[0] * dk, col[1] * dk, col[2] * dk];
        albedo.data[pi * 4] = b8(srgb(Math.min(1, col[0])));
        albedo.data[pi * 4 + 1] = b8(srgb(Math.min(1, col[1])));
        albedo.data[pi * 4 + 2] = b8(srgb(Math.min(1, col[2])));
        albedo.data[pi * 4 + 3] = 255;

        // Matte over the palm, the wrist and the creases (0.55 .. 0.68) and drier over the back of the
        // hand, smoother where the skin is stretched over the knuckles and the fingertip pads (0.37).
        const smooth = Math.min(1, Math.max(tip, knuck * 2.6 * ctx.dorsal, fold * 0.7));
        let rough = 0.54 + 0.05 * ctx.palmar + 0.03 * sstep(30, 0, hs) + 0.03 * pads;
        rough += 0.06 * ctx.dorsal * (1 - smooth);
        rough += (0.37 - rough) * smooth;
        rough += (0.68 - rough) * Math.min(1, crease * 1.4 + knuckle * 0.5 * (1 - smooth));
        rough += m2 * 0.025;
        // The folds around a nail are lit through the plate and the thin skin: no dark ring.
        const nearNail = Math.min(1, Math.max(nm.inside, nm.fold, nm.side) * 1.3) * nailSide;
        const occlusion = Math.max(ao * (1 - 0.3 * crease), nearNail * 0.92);
        orm.data[pi * 4] = b8(occlusion);
        orm.data[pi * 4 + 1] = b8(Math.min(0.7, Math.max(0.35, rough)));
        orm.data[pi * 4 + 2] = 0;
        orm.data[pi * 4 + 3] = 255;

        // Skin shader maps.
        const pores = 0.8 * ctx.dorsal + ctx.palmar * (0.3 - 0.15 * tip) + (1 - ctx.dorsal - ctx.palmar) * 0.55;
        shp.data[pi * 4] = b8(Math.min(1, thick / SHAPE_THICKNESS));
        shp.data[pi * 4 + 1] = b8(Math.min(1, Math.max(0, curv * 6)));
        shp.data[pi * 4 + 2] = b8(1 - 0.15 * nm.inside * nailSide);
        shp.data[pi * 4 + 3] = b8(pores * (1 - crease * 0.5));
        const thin = sstep(28, 9, thick);
        zones.data[pi * 4] = b8(Math.min(1, tip * ctx.palmar * 0.8 + fold * 0.6));
        zones.data[pi * 4 + 1] = 0;
        zones.data[pi * 4 + 2] = 0;
        zones.data[pi * 4 + 3] = b8(thin);
      }
  }
  if (flat.reserved) bakeNails(nails, o, flat.reserved, { albedo, normal, orm, shape: shp, zones }, mask);
  fillOut([albedo, normal, orm, shp, zones], mask);
  return { albedo, normal, orm, shape: shp, zones };
}

/** The nails, one column each in the box `rect` (UV units) of the skin maps. */
function bakeNails(nails: NailMesh, o: BakeOptions, rect: [number, number, number, number], maps: HandMaps, mask: Uint8Array): void {
  const size = o.size;
  const { albedo, normal, orm, shape, zones } = maps;
  const cols = o.nailColumns;
  const x0 = Math.ceil(rect[0] * size);
  const y0 = Math.ceil(rect[1] * size);
  const x1 = Math.floor((rect[0] + rect[2]) * size);
  const y1 = Math.floor((rect[1] + rect[3]) * size);
  // The plate is clear keratin, so every colour is the finger's own skin seen through it: the bed a
  // little pinker, the lunula at the root a little paler, the free edge past the bed ivory. Toward
  // the folds the plate turns to plain skin, so its outline never shows as a border.
  const SKIN = mix(DORSAL, FLUSH, 0.3);
  const BED = mix(SKIN, L(0.9, 0.6, 0.6), 0.3);
  const LUNULA = mix(SKIN, L(0.93, 0.84, 0.8), 0.5);
  const FREE = mix(SKIN, L(0.94, 0.9, 0.84), 0.45);
  // How far each lunula reaches along its nail, from the plate's hidden root.
  const lunula = [0.3, 0.23, 0.22, 0.2, 0.15];
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const u = ((px + 0.5) / size - rect[0]) / rect[2];
      const v = ((py + 0.5) / size - rect[1]) / rect[3];
      const k = Math.min(cols - 1, Math.floor(u * cols));
      const a = ((u * cols - k - 0.08) / 0.84) * 2 - 1;
      const s = (v - 0.04) / 0.92;
      const fe = nails.freeEdge[k] ?? 0.85;
      let col = BED;
      // Lunula: a half disc out from the root, feathered into the bed.
      const e = Math.hypot(s / lunula[k], a / 0.82);
      col = mix(col, LUNULA, (1 - sstep(0.3, 1.15, e)) * 0.45);
      const free = sstep(fe - 0.015, fe + 0.03, s);
      col = mix(col, SKIN, Math.max(sstep(0.7, 1, Math.abs(a)), 1 - sstep(0.03, 0.13, s)) * 0.7 * (1 - free));
      col = mix(col, FREE, free);
      const n = gnoise3(a * 1.5, s * 2.5, k * 5, o.seed + 13);
      const b = 1 + n * 0.012;
      col = [col[0] * b, col[1] * b, col[2] * b];
      mask[py * size + px] = 1;
      const i = (py * size + px) * 4;
      albedo.data[i] = b8(srgb(Math.min(1, col[0])));
      albedo.data[i + 1] = b8(srgb(Math.min(1, col[1])));
      albedo.data[i + 2] = b8(srgb(Math.min(1, col[2])));
      albedo.data[i + 3] = 255;
      // Smooth: the plate's own curve does all the shaping.
      normal.data[i] = 128;
      normal.data[i + 1] = 128;
      normal.data[i + 2] = 255;
      normal.data[i + 3] = 255;
      orm.data[i] = 255;
      orm.data[i + 1] = b8(0.15 + 0.15 * free);
      orm.data[i + 2] = 0;
      orm.data[i + 3] = 255;
      // The skin shader never shades the nails; neutral values keep filtering at the box's edge calm.
      shape.data[i] = b8(0.15);
      shape.data[i + 1] = 0;
      shape.data[i + 2] = 0;
      shape.data[i + 3] = 0;
      zones.data[i] = zones.data[i + 1] = zones.data[i + 2] = zones.data[i + 3] = 0;
    }
}
