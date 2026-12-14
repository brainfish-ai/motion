// The hand as one signed distance field: every digit is a tube of elliptical sections along its bones
// (fuller on the palm side, wider over the joints) ending in a rounded pad, and the palm is the four
// metacarpals blended into one slab with the thenar and hypothenar pads, the pads under the knuckles,
// the hollow between them, the finger webs and the wrist. Tendons, veins and the nail beds are small
// displacements on top. Polygonising the zero level gives one continuous surface with no seams.
import type { V3 } from "../../model/vec.ts";
import { cross, norm, sub } from "../../model/vec.ts";
import { ACROSS, ALONG, BACK, type DigitName, type HandSkeleton, handCoords, handPoint, sectionAt } from "./skeleton.ts";

const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
const sstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Distance to an axis-aligned ellipse (a close estimate, exact on the curve). */
function ell2(x: number, y: number, rx: number, ry: number): number {
  const a = x / rx;
  const b = y / ry;
  const k0 = Math.sqrt(a * a + b * b);
  const c = a / rx;
  const d = b / ry;
  const k1 = Math.sqrt(c * c + d * d);
  return k1 < 1e-9 ? -Math.min(rx, ry) : (k0 * (k0 - 1)) / k1;
}
function ell3(x: number, y: number, z: number, rx: number, ry: number, rz: number): number {
  const a = x / rx;
  const b = y / ry;
  const c = z / rz;
  const k0 = Math.sqrt(a * a + b * b + c * c);
  const d = a / rx;
  const e = b / ry;
  const f = c / rz;
  const k1 = Math.sqrt(d * d + e * e + f * f);
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

/** An oriented ellipsoid, in mm. */
interface Blob {
  c: V3;
  u: V3;
  v: V3;
  w: V3;
  r: V3;
}
function blob(b: Blob, x: number, y: number, z: number): number {
  const dx = x - b.c[0];
  const dy = y - b.c[1];
  const dz = z - b.c[2];
  return ell3(dx * b.u[0] + dy * b.u[1] + dz * b.u[2], dx * b.v[0] + dy * b.v[1] + dz * b.v[2], dx * b.w[0] + dy * b.w[1] + dz * b.w[2], b.r[0], b.r[1], b.r[2]);
}

/** One bone of a tube, in mm. */
interface Seg {
  digit: number;
  bone: number;
  a: V3;
  u: V3;
  v: V3;
  w: V3;
  len: number;
  t0: number;
  /** Rounded end past `len` this long (the fingertip), or 0 for a joint. */
  cap: number;
  sections: { t: number; across: number; back: number; palm: number }[];
}

/** Where a point sits on a digit. */
export interface DigitHit {
  digit: number;
  bone: number;
  /** Mm along the digit (0 at the knuckle), clamped to the flesh. */
  t: number;
  /** Mm along the bone past its end (positive beyond the fingertip). */
  over: number;
  /** Mm across the bone (toward the little finger) and out of its back. */
  v: number;
  w: number;
  /** Signed distance to this digit's tube, mm. */
  d: number;
}

export interface NailFrame {
  digit: DigitName;
  /** The nail's frame, mm: along the distal bone, centred on its cross-section and turned to its axes. */
  a: V3;
  u: V3;
  v: V3;
  w: V3;
  /** Along the bone, mm: where the nail emerges from the fold at its centre, where the flesh ends. */
  base: number;
  end: number;
  /** Half width at the base and at the free edge, mm. */
  halfBase: number;
  halfTip: number;
  /** The cuticle arches this far toward the tip at the sides, mm. */
  arch: number;
  /** Where the plate leaves the skin (the free edge starts) and where it ends, at its centre, mm. */
  attach: number;
  tip: number;
  /** The finger's own surface under the plate's centre line, and how far it falls by the plate's
   * edges, mm, every `NAIL_STEP` along `u` from `u0`. */
  ridge: Float64Array;
  drop: Float64Array;
  u0: number;
  /** The plate's centre line: a gentle curve (`c0 + c1 u + c2 u^2`, mm) fitted to the ridge, so the
   * plate runs smooth over the joint's bulge and the fingertip's fall instead of taking them up. */
  curve: [number, number, number];
  /** How much of the finger's fall across the plate follows: under 1 is a flatter arch. */
  dome: number;
}

export interface ShapeOptions {
  /** Forearm left past the wrist joint, metres (default 0.11). */
  forearm?: number;
  /** Raised veins on the back of the hand, 0..1 (default 1). */
  veins?: number;
}

const DIGITS: DigitName[] = ["thumb", "index", "middle", "ring", "pinky"];

export class HandShape {
  readonly skeleton: HandSkeleton;
  readonly segs: Seg[] = [];
  readonly nails: NailFrame[] = [];
  private readonly meta: Seg[] = [];
  private readonly wristTube: Seg;
  private readonly pads: Blob[] = [];
  private readonly webs: Blob[] = [];
  private readonly knuckles: Blob[] = [];
  private readonly tips: Blob[] = [];
  private readonly thenar: Blob;
  private readonly hypothenar: Blob;
  private readonly hollow: Blob;
  private readonly dorsum: Blob;
  private readonly thumbWeb: Blob;
  private readonly lines: Line[] = [];
  private readonly forearm: number;

  constructor(skeleton: HandSkeleton, o: ShapeOptions = {}) {
    this.skeleton = skeleton;
    this.forearm = (o.forearm ?? 0.11) * 1000;
    const mm = (p: V3): V3 => [p[0] * 1000, p[1] * 1000, p[2] * 1000];
    const hp = (s: number, a: number, h: number) => mm(handPoint(s, a, h));

    DIGITS.forEach((name, di) => {
      const dg = skeleton.digits[name];
      const first = name === "thumb" ? 0 : 1;
      for (let b = first; b < dg.bones.length; b++) {
        const bone = dg.bones[b];
        this.segs.push({ digit: di, bone: b, a: mm(bone.from), u: bone.u, v: bone.v, w: bone.w, len: bone.length * 1000, t0: bone.t0, cap: b === dg.bones.length - 1 ? dg.cap : 0, sections: dg.sections });
      }
      if (name !== "thumb") {
        const bone = dg.bones[0];
        this.meta.push({
          digit: di,
          bone: 0,
          a: mm(bone.from),
          u: bone.u,
          v: bone.v,
          w: bone.w,
          len: bone.length * 1000 + 3,
          t0: bone.t0,
          cap: 0,
          sections: [
            { t: bone.t0, across: 9.6, back: 8.4, palm: 12.0 },
            { t: bone.t0 * 0.45, across: 10.2, back: 7.6, palm: 12.6 },
            { t: 0, across: 10.6, back: 8.0, palm: 12.2 },
          ],
        });
        const mcp = mm(dg.joints[1]);
        const pad = (s: number, h: number): V3 => [mcp[0] + ALONG[0] * s + BACK[0] * h, mcp[1] + ALONG[1] * s + BACK[1] * h, mcp[2] + ALONG[2] * s + BACK[2] * h];
        const pinky = name === "pinky";
        this.pads.push({ c: pad(3.5, pinky ? -6.8 : -8.5), u: bone.u, v: bone.v, w: bone.w, r: [11.5, pinky ? 7.0 : 9.0, pinky ? 5.8 : 6.5] });
        // The metacarpal head: a rounded condyle that stands out of the back of the hand.
        this.knuckles.push({ c: pad(-2.5, 3.4), u: bone.u, v: bone.v, w: bone.w, r: [7.6, pinky ? 6.8 : 8.0, 4.4] });
      }
      // The fingertip pulp: bulbous, a little off-centre and different on every finger.
      const last = dg.bones[dg.bones.length - 1];
      const asym = [0.35, -0.45, 0.3, -0.25, 0.4][di];
      const [, , palm] = sectionAt(dg.sections, last.t0 + last.length * 1000 * 0.6);
      const at = (u: number, v: number, w: number): V3 => {
        const a = mm(last.from);
        return [a[0] + last.u[0] * u + last.v[0] * v + last.w[0] * w, a[1] + last.u[1] * u + last.v[1] * v + last.w[1] * w, a[2] + last.u[2] * u + last.v[2] * v + last.w[2] * w];
      };
      const L = last.length * 1000;
      const [across] = sectionAt(dg.sections, last.t0 + L);
      this.tips.push({ c: at(L * 0.72, asym, -palm * 0.32), u: last.u, v: last.v, w: last.w, r: [L * 0.62, across * 0.86, palm * 0.72] });
      // The nail sits on the back of the distal phalanx (fitted to it once the whole shape is built).
      const thumb = name === "thumb";
      this.nails.push({
        digit: name,
        a: mm(last.from),
        u: last.u,
        v: last.v,
        w: last.w,
        base: L * (thumb ? 0.2 : 0.24),
        end: L + dg.cap,
        halfBase: 0,
        halfTip: 0,
        arch: thumb ? 4.3 : 3.8,
        attach: 0,
        tip: 0,
        ridge: new Float64Array(0),
        drop: new Float64Array(0),
        u0: 0,
        curve: [0, 0, 0],
        dome: thumb ? 0.62 : 0.8,
      });
    });

    const S = this.skeleton.digits;
    const tm = S.thumb.bones[0];
    const fa = this.forearm;
    this.wristTube = {
      digit: -1,
      bone: -1,
      a: hp(26, 9, -1.5),
      u: norm(sub(hp(-fa, 6.5, 0.5), hp(26, 9, -1.5))),
      v: ACROSS,
      w: BACK,
      len: fa + 26,
      t0: -26,
      cap: 15,
      sections: [
        { t: -26, across: 29.5, back: 12.5, palm: 15.5 },
        { t: -8, across: 28.5, back: 14.5, palm: 17.5 },
        { t: 6, across: 27.5, back: 16, palm: 18 },
        { t: 45, across: 30, back: 18.5, palm: 19.5 },
        { t: fa + 26, across: 33, back: 21, palm: 21.5 },
      ],
    };
    // The wrist tube's local `t` runs from the palm toward the elbow.
    const thumbCmc = mm(tm.from);
    const tw = (u: number, v: number, w: number): V3 => [thumbCmc[0] + tm.u[0] * u + tm.v[0] * v + tm.w[0] * w, thumbCmc[1] + tm.u[1] * u + tm.v[1] * v + tm.w[1] * w, thumbCmc[2] + tm.u[2] * u + tm.v[2] * v + tm.w[2] * w];
    this.thenar = { c: tw(15, 8.5, -8), u: tm.u, v: tm.v, w: tm.w, r: [29, 18.5, 11.5] };
    this.hypothenar = { c: hp(42, 31.5, -6.5), u: ALONG, v: ACROSS, w: BACK, r: [30, 10, 10.5] };
    // A shallow cup between the pads: broad and soft-edged, so it never leaves a fold against them.
    this.hollow = { c: hp(56, 9, -24), u: ALONG, v: ACROSS, w: BACK, r: [26, 14, 6.5] };
    // The back of the hand over the metacarpals: fills the troughs between them into one gentle arch.
    this.dorsum = { c: hp(50, 13, 1.5), u: ALONG, v: ACROSS, w: BACK, r: [40, 25, 8.2] };

    const axis = (d: DigitName, t: number): V3 => {
      const seg = this.segs.find((s) => DIGITS[s.digit] === d && t >= s.t0 - 1e-6 && t <= s.t0 + s.len + 1e-6)!;
      const k = t - seg.t0;
      return [seg.a[0] + seg.u[0] * k, seg.a[1] + seg.u[1] * k, seg.a[2] + seg.u[2] * k];
    };
    const pairs: [DigitName, DigitName, number][] = [
      ["index", "middle", 12],
      ["middle", "ring", 12.5],
      ["ring", "pinky", 11],
    ];
    for (const [p, q, t] of pairs) {
      const a = axis(p, t);
      const b = axis(q, t);
      const across = norm(sub(b, a));
      const w0 = BACK;
      const u = norm(cross(across, w0));
      const along = u[1] > 0 ? ([-u[0], -u[1], -u[2]] as V3) : u;
      const half = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2;
      this.webs.push({ c: [(a[0] + b[0]) / 2 - BACK[0] * 2.5, (a[1] + b[1]) / 2 - BACK[1] * 2.5, (a[2] + b[2]) / 2 - BACK[2] * 2.5], u: along, v: across, w: norm(cross(along, across)), r: [9.5, half + 1, 5.5] });
    }
    {
      const a = axis("thumb", 4);
      const b = mm(handPoint(72, -14.5, -1.5));
      const across = norm(sub(b, a));
      const up = norm(cross(across, cross(BACK, across)));
      const along = norm(cross(up, across));
      const half = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2;
      this.thumbWeb = { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], u: along, v: across, w: up, r: [14, half + 2, 6.2] };
    }

    // Extensor tendons fan out from the wrist to each knuckle; veins run from the webs and the
    // knuckles to the wrist, gathering on the thumb side and the little finger side. In hand mm
    // (along, across).
    for (const d of ["index", "middle", "ring", "pinky"] as DigitName[]) {
      const [s, a] = handCoords(S[d].joints[1]);
      this.lines.push(line([[s - 9, a], [s * 0.55, a * 0.55 + 4], [12, 6 + a * 0.18]], d === "pinky" ? 0.2 : 0.3, 4.8, "tendon"));
    }
    const v = o.veins ?? 1;
    if (v > 0) {
      const veins: [number, number][][] = [
        [[84, -6], [72, -4], [58, -6.5], [44, -10], [28, -14], [8, -15], [-30, -13], [-70, -12]],
        [[83, 14], [70, 12], [58, 6], [50, -1], [44, -10]],
        [[80, 32], [68, 30], [55, 27], [40, 23], [22, 20], [4, 17], [-34, 14], [-72, 10]],
        [[76, 22], [64, 18], [55, 22], [46, 23.5]],
        [[60, 6], [50, 10], [42, 15], [34, 21]],
      ];
      veins.forEach((pts, i) => this.lines.push(line(meander(pts, i), (i < 3 ? 0.4 : 0.26) * v, i < 3 ? 2.7 : 2.0, "vein")));
    }
    this.nails.forEach((n) => this.fitNail(n));
  }

  /** Fits a nail to its fingertip: the frame moved to the centre of the distal phalanx's cross-section
   * and turned to its axes (not the joint's), the plate as wide as a share of that section, its root
   * far enough back for a long plate and its free edge just past the fingertip, and the finger's own
   * surface along and across the plate, which the plate and its bed are built on. */
  private fitNail(n: NailFrame): void {
    const di = DIGITS.indexOf(n.digit);
    const thumb = di === 0;
    const own = (p: V3) => smin(this.digitOnly(di, p[0], p[1], p[2]), blob(this.tips[di], p[0], p[1], p[2]), 3);
    const at = (u: number, v: number, w: number): V3 => [n.a[0] + n.u[0] * u + n.v[0] * v + n.w[0] * w, n.a[1] + n.u[1] * u + n.v[1] * v + n.w[1] * w, n.a[2] + n.u[2] * u + n.v[2] * v + n.w[2] * w];
    // Out from the frame's axis at `u` along (cos, sin) of the (v, w) plane to the surface of `f`.
    const reach = (f: (p: V3) => number, u: number, v0: number, cv: number, cw: number, far = 20): number => {
      let lo = 0;
      let hi = far;
      for (let i = 0; i < 28; i++) {
        const m = (lo + hi) / 2;
        if (f(at(u, v0 + cv * m, cw * m)) < 0) lo = m;
        else hi = m;
      }
      return lo;
    };
    const section = (u: number): [number, number][] => {
      const pts: [number, number][] = [];
      for (let k = 0; k < 64; k++) {
        const t = (k / 64) * 2 * Math.PI;
        const r = reach(own, u, 0, Math.cos(t), Math.sin(t));
        pts.push([Math.cos(t) * r, Math.sin(t) * r]);
      }
      return pts;
    };
    // Centroid and principal axes of the section halfway along the plate.
    const sec = section(n.base + (n.end - n.base) * 0.45);
    let A = 0;
    let cx = 0;
    let cy = 0;
    let ixx = 0;
    let iyy = 0;
    let ixy = 0;
    for (let k = 0; k < sec.length; k++) {
      const [x0, y0] = sec[k];
      const [x1, y1] = sec[(k + 1) % sec.length];
      const c = x0 * y1 - x1 * y0;
      A += c / 2;
      cx += ((x0 + x1) * c) / 6;
      cy += ((y0 + y1) * c) / 6;
      ixx += ((x0 * x0 + x0 * x1 + x1 * x1) * c) / 12;
      iyy += ((y0 * y0 + y0 * y1 + y1 * y1) * c) / 12;
      ixy += ((x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c) / 24;
    }
    cx /= A;
    cy /= A;
    const sxx = ixx - A * cx * cx;
    const syy = iyy - A * cy * cy;
    const sxy = ixy - A * cx * cy;
    // The wide axis runs across the finger; never turn more than 30 degrees off the bone's.
    const th = Math.max(-0.52, Math.min(0.52, 0.5 * Math.atan2(2 * sxy, sxx - syy)));
    const c = Math.cos(th);
    const s = Math.sin(th);
    const v: V3 = [n.v[0] * c + n.w[0] * s, n.v[1] * c + n.w[1] * s, n.v[2] * c + n.w[2] * s];
    const w: V3 = [n.w[0] * c - n.v[0] * s, n.w[1] * c - n.v[1] * s, n.w[2] * c - n.v[2] * s];
    n.a = at(0, cx, cy);
    n.v = v;
    n.w = w;
    // Widths across the new axis near the root and toward the tip.
    const width = (u: number) => reach(own, u, 0, 1, 0) + reach(own, u, 0, -1, 0);
    const share = thumb ? 0.86 : 0.74;
    // The fingertip: as far along the bone as the flesh goes at the plate's centre.
    let tip = n.end - 6;
    for (let u = n.end - 6; u < n.end + 8; u += 0.1) {
      let inside = false;
      for (let ww = -4; ww <= 9 && !inside; ww += 0.5) inside = own(at(u, 0, ww)) < 0;
      if (!inside) break;
      tip = u;
    }
    // The visible plate, fold to free edge, covers about half of the fingertip's length; the free
    // edge is a sliver just past the flesh.
    const len = (thumb ? 0.5 : 0.48) * tip;
    n.tip = tip;
    n.base = n.tip - len;
    n.end = tip;
    n.attach = tip - (thumb ? 0.9 : 0.8);
    n.arch = len * 0.3;
    n.halfBase = (share / 2) * 0.86 * width(n.base + (n.attach - n.base) * 0.3);
    n.halfTip = (share / 2) * width(n.attach - 1);
    // The finger's own surface (no bed) under the plate's centre and at its edges.
    const bare = (p: V3) => this.bare(p[0], p[1], p[2]);
    n.u0 = n.base - 6;
    const count = Math.ceil((n.tip + 2 - n.u0) / NAIL_STEP) + 1;
    n.ridge = new Float64Array(count);
    n.drop = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const u = Math.min(n.u0 + i * NAIL_STEP, n.attach);
      const h = reach(bare, u, 0, 0, 1);
      const half = nailHalf(n, u);
      const side = (reach(bare, u, -half, 0, 1) + reach(bare, u, half, 0, 1)) / 2;
      n.ridge[i] = h;
      n.drop[i] = Math.max(0, Math.min(3.5, h - side));
    }
    // Least squares over the bed, in u relative to the plate's middle; never curving up.
    const um = (n.base + n.attach) / 2;
    const S = [0, 0, 0, 0, 0];
    const T = [0, 0, 0];
    for (let u = n.base + 0.5; u <= n.attach; u += NAIL_STEP) {
      const x = u - um;
      const h = nailTable(n, n.ridge, u);
      for (let k = 0; k < 5; k++) S[k] += x ** k;
      for (let k = 0; k < 3; k++) T[k] += h * x ** k;
    }
    const det3 = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const M = [
      [S[0], S[1], S[2]],
      [S[1], S[2], S[3]],
      [S[2], S[3], S[4]],
    ];
    const D = det3(M);
    const col = (k: number) => det3(M.map((r, i) => r.map((x, j) => (j === k ? T[i] : x)))) / D;
    let [c0, c1, c2] = [col(0), col(1), col(2)];
    if (c2 > 0) {
      c2 = 0;
      c1 = (T[1] * S[0] - T[0] * S[1]) / (S[2] * S[0] - S[1] * S[1]);
      c0 = (T[0] - c1 * S[1]) / S[0];
    }
    // Back to u from 0.
    n.curve = [c0 - c1 * um + c2 * um * um, c1 - 2 * c2 * um, c2];
  }

  /** How much a point (mm) belongs to the thumb and its ball rather than the rest of the palm, 0..1. */
  thumbMix(x: number, y: number, z: number): number {
    let palm = this.tube(this.meta[0], x, y, z);
    for (let i = 1; i < this.meta.length; i++) palm = smin(palm, this.tube(this.meta[i], x, y, z), 12);
    palm = smin(palm, blob(this.hypothenar, x, y, z), 10);
    for (const p of this.pads) palm = smin(palm, blob(p, x, y, z), 7);
    const thumb = smin(this.digitOnly(0, x, y, z), blob(this.thenar, x, y, z), 6);
    return sstep(-8, 8, palm - thumb);
  }

  /** Out of the back of the hand at a point (mm): the thumbnail's way on the thumb, blending into the palm's. */
  backAt(x: number, y: number, z: number): V3 {
    const k = this.thumbMix(x, y, z);
    let best = Infinity;
    let w: V3 = BACK;
    for (const s of this.segs) {
      if (s.digit !== 0) continue;
      const d = this.tube(s, x, y, z);
      if (d < best) {
        best = d;
        w = s.w;
      }
    }
    return norm([BACK[0] * (1 - k) + w[0] * k, BACK[1] * (1 - k) + w[1] * k, BACK[2] * (1 - k) + w[2] * k]);
  }

  /** Signed distance in metres (negative inside). */
  sdf(x: number, y: number, z: number): number {
    return this.mm(x * 1000, y * 1000, z * 1000) / 1000;
  }

  /** Signed distance in mm from a point in mm. */
  mm(x: number, y: number, z: number): number {
    return this.eval(x, y, z, true);
  }

  /** The skin without the folds around the nails: the bed each plate rests on. */
  bed(x: number, y: number, z: number): number {
    return this.eval(x, y, z, false);
  }

  /** The skin with no nail bed at all: the finger's own surface the plates are shaped from. */
  bare(x: number, y: number, z: number): number {
    return this.eval(x, y, z, false, false);
  }

  private eval(x: number, y: number, z: number, folds: boolean, bed = true): number {
    if (bed) return this.nailBed(x, y, z, this.eval(x, y, z, false, false), folds);
    let palm = this.tube(this.meta[0], x, y, z);
    for (let i = 1; i < this.meta.length; i++) palm = smin(palm, this.tube(this.meta[i], x, y, z), 14);
    palm = smin(palm, blob(this.dorsum, x, y, z), 8);
    palm = smin(palm, this.tube(this.wristTube, x, y, z), 18);
    palm = smin(palm, blob(this.hypothenar, x, y, z), 13);
    palm = smin(palm, blob(this.thenar, x, y, z), 16);
    for (const p of this.pads) palm = smin(palm, blob(p, x, y, z), 8);
    for (const k of this.knuckles) palm = smin(palm, blob(k, x, y, z), 7.5);
    for (const w of this.webs) palm = smin(palm, blob(w, x, y, z), 5);
    palm = smin(palm, blob(this.thumbWeb, x, y, z), 8);
    palm = smax(palm, -blob(this.hollow, x, y, z), 20);

    let fingers = Infinity;
    let thumb = Infinity;
    for (let di = 0; di < 5; di++) {
      const d = smin(this.digitOnly(di, x, y, z), blob(this.tips[di], x, y, z), 3);
      if (di === 0) thumb = d;
      else fingers = fingers === Infinity ? d : smin(fingers, d, 1);
    }
    let d = smin(palm, fingers, 6.5);
    d = smin(d, thumb, 10);
    return d - this.relief(x, y, z, d);
  }

  /** One digit alone, its bones blended across the joints (so its neighbours stay apart). */
  private digitOnly(di: number, x: number, y: number, z: number): number {
    let d = Infinity;
    // The thumb's short, thick bones need a wider blend or its joint reads as a kink.
    const k = di === 0 ? 2.6 : 1.2;
    for (const s of this.segs) if (s.digit === di) d = d === Infinity ? this.tube(s, x, y, z) : smin(d, this.tube(s, x, y, z), k);
    return d;
  }

  private tube(s: Seg, x: number, y: number, z: number): number {
    const qx = x - s.a[0];
    const qy = y - s.a[1];
    const qz = z - s.a[2];
    const uu = qx * s.u[0] + qy * s.u[1] + qz * s.u[2];
    const vv = qx * s.v[0] + qy * s.v[1] + qz * s.v[2];
    const ww = qx * s.w[0] + qy * s.w[1] + qz * s.w[2];
    const uc = uu < 0 ? 0 : uu > s.len ? s.len : uu;
    const [rv, rd, rp] = sectionAt(s.sections, s.t0 + uc);
    // Blend the back and palm radii across the side, so the curvature has no step there.
    const rw = rp + (rd - rp) * sstep(-0.35 * rv, 0.35 * rv, ww);
    if (uu === uc) return ell2(vv, ww, rv, rw);
    const over = uu - uc;
    // The end radius blends across the side: switching it with `rw` would tear the field there.
    const rax = over > 0 && s.cap > 0 ? s.cap : Math.min(rv, rp + (rd - rp) * sstep(-2, 2, ww));
    return ell3(over, vv, ww, rax, rv, rw);
  }

  /** The skin `d` with each nail's bed and folds: under the plate the skin sinks to just below it, so
   * the plate sits in it; a low wall of skin rises around the plate, rolling over its root (the cuticle)
   * and along its sides, a little above the plate's edge so the edge tucks under it (mm). */
  private nailBed(x: number, y: number, z: number, d: number, folds: boolean): number {
    for (const n of this.nails) {
      const qx = x - n.a[0];
      const qy = y - n.a[1];
      const qz = z - n.a[2];
      const u = qx * n.u[0] + qy * n.u[1] + qz * n.u[2];
      if (u < n.base - 5 || u > n.tip + 2) continue;
      const w = qx * n.w[0] + qy * n.w[1] + qz * n.w[2];
      if (w < 0) continue;
      const v = qx * n.v[0] + qy * n.v[1] + qz * n.v[2];
      const m = nailMask(n, u, v);
      const up = sstep(0, 2, w);
      // Past the bed the fingertip must stay under the plate a little beyond its edges too: the
      // plate is flatter than the finger, whose sides would otherwise poke through its corners.
      const cut = (1 - sstep(1, 1.35, Math.abs(m.across))) * sstep(n.attach - 1, n.attach, u) * (1 - sstep(n.tip, n.tip + 1, u));
      if (m.inside > 0 || cut > 0) {
        // Never higher than the plate's underside; where the finger already falls away (toward the
        // free edge, and at the sides of the flatter plate) it keeps its own shape.
        const bed = w - (plateTop(n, u, v) - NAIL_THICK - 0.03);
        // Up to the free edge the bed hugs the plate; past it the finger falls away on its own.
        const hug = 1 - sstep(n.attach - 1.2, n.attach + 0.2, u);
        d += up * (m.inside * hug * (bed - d) + Math.max(m.inside * (1 - hug), cut) * (smax(d, bed, 0.3) - d));
      }
      if (folds) {
        const uu = bedU(n, u);
        // How far the plate's centre stands above the finger's own surface here.
        const above = plateLine(n, uu) - nailTable(n, n.ridge, uu) + NAIL_LIFT;
        // The lateral folds: a crest a hair above the plate's edge, just over it, falling away
        // broadly into the finger's side, which a flatter plate leaves lower than its edge.
        const wall = Math.max(0.25, above + (1 - nailDome(n, uu)) * nailTable(n, n.drop, uu) + 0.08);
        const sd = (Math.abs(m.across) - 0.99) * nailHalf(n, u);
        const root = cuticle(n, m.across);
        // Toward the free edge the lip draws back off the plate and dies away before the corners.
        const lip = 0.9 - 0.6 * sstep(n.attach - 4, n.attach - 0.5, u);
        const lat = (sd < 0 ? Math.exp(-((sd / lip) ** 2)) : 1 - sstep(0, n.digit === "thumb" ? 3.2 : 2.6, sd)) * sstep(root - 3, root, u) * (1 - sstep(n.attach - 1.8, n.attach + 0.1, u));
        if (m.fold <= 0 && lat <= 0) continue;
        const fold = NAIL_FOLD + Math.max(0, above - NAIL_LIFT);
        const r1 = m.fold * fold;
        const r2 = lat * wall;
        // Where the two meet at the corners they merge rather than stack.
        d -= (r1 + r2 - (r1 * r2) / Math.max(fold, wall)) * up;
      }
    }
    return d;
  }

  /** Tendons and veins standing out of the back of the hand (mm, outward). */
  private relief(x: number, y: number, z: number, d: number): number {
    if (d > 4 || d < -4) return 0;
    const px = x / 1000 - handPointCache[0];
    const py = y / 1000 - handPointCache[1];
    const pz = z / 1000 - handPointCache[2];
    const s = (px * ALONG[0] + py * ALONG[1] + pz * ALONG[2]) * 1000;
    const a = (px * ACROSS[0] + py * ACROSS[1] + pz * ACROSS[2]) * 1000;
    const h = (px * BACK[0] + py * BACK[1] + pz * BACK[2]) * 1000;
    if (s > 92 || s < -this.forearm) return 0;
    const back = sstep(1, 9, h - backMid(s, a));
    if (back <= 0) return 0;
    let r = 0;
    for (const l of this.lines) r += l.amp * lineWeight(l, s, a);
    // Where two cross, they merge into one rounded bump instead of stacking.
    return (r / (1 + r * 0.6)) * back;
  }

  /** How much a vein runs under hand point (along, across) mm, 0 .. 1: where the skin tints over it. */
  veinAt(s: number, a: number): number {
    let m = 0;
    for (const l of this.lines) if (l.kind === "vein") m = Math.max(m, lineWeight(l, s, a));
    return m;
  }
}

const handPointCache = handPoint(0, 0, 0);

type Line = ReturnType<typeof line>;

function lineWeight(l: Line, s: number, a: number): number {
  if (s < l.box[0] || s > l.box[1] || a < l.box[2] || a > l.box[3]) return 0;
  const dd = polyDist(l.pts, s, a);
  if (dd.d > l.sigma * 3.5) return 0;
  // A tendon is strongest over the middle of the hand, sinking into the knuckles and under the wrist.
  if (l.kind === "tendon") return Math.exp(-((dd.d / l.sigma) ** 2)) * sstep(0, 0.3, dd.f) * (1 - sstep(0.62, 0.92, dd.f));
  // A vein swells and sinks along its course and narrows as it goes, so it never reads as a tube.
  const k = dd.f * l.len;
  const swell = 0.5 + 0.5 * sstep(-0.6, 0.6, Math.sin(k * 0.19 + l.seed * 2.3) + 0.6 * Math.sin(k * 0.47 + l.seed * 5.1));
  const width = l.sigma * (1.15 - 0.35 * dd.f) * (0.8 + 0.3 * swell);
  return Math.exp(-((dd.d / width) ** 2)) * swell * sstep(0, 0.12, dd.f) * (1 - 0.7 * sstep(0.85, 1, dd.f)) * (1 - 0.85 * sstep(5, -35, s));
}

function line(pts: [number, number][], amp: number, sigma: number, kind: "tendon" | "vein") {
  const r = sigma * 3.5;
  const box: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [s, a] of pts) {
    box[0] = Math.min(box[0], s - r);
    box[1] = Math.max(box[1], s + r);
    box[2] = Math.min(box[2], a - r);
    box[3] = Math.max(box[3], a + r);
  }
  let len = 0;
  for (let i = 0; i + 1 < pts.length; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return { pts, amp, sigma, kind, box, len, seed: (pts[0][0] * 0.37 + pts[0][1] * 0.61) % 7 };
}

/** A vein's course with a gentle seeded wander between its control points (hand mm). */
function meander(pts: [number, number][], seed: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [s0, a0] = pts[i];
    const [s1, a1] = pts[i + 1];
    const l = Math.hypot(s1 - s0, a1 - a0);
    const steps = Math.max(2, Math.ceil(l / 2.5));
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const s = s0 + (s1 - s0) * t;
      const w = Math.sin(s * 0.21 + seed * 1.7) * 1.1 + Math.sin(s * 0.53 + seed * 4.1) * 0.45;
      out.push([s, a0 + (a1 - a0) * t + w * Math.sin(Math.PI * t) ** 0.5]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Height (mm, out of the back) that separates the back of the hand from the palm side. */
export function backMid(s: number, a: number): number {
  if (s < 10) return 0;
  return 2 - Math.max(0, a - 20) * 0.12;
}

/** Distance (mm) to a polyline in the hand plane and how far along it (0..1) the nearest point is. */
export function polyDist(pts: [number, number][], s: number, a: number): { d: number; f: number } {
  let best = Infinity;
  let at = 0;
  let total = 0;
  const lens: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    lens.push(l);
    total += l;
  }
  let run = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i];
    const ex = pts[i + 1][0] - x0;
    const ey = pts[i + 1][1] - y0;
    const l2 = ex * ex + ey * ey || 1;
    let t = ((s - x0) * ex + (a - y0) * ey) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(s - x0 - ex * t, a - y0 - ey * t);
    if (d < best) {
      best = d;
      at = (run + t * lens[i]) / total;
    }
    run += lens[i];
  }
  return { d: best, f: at };
}

/** Where a point falls on a nail (`u`, `v` in the distal bone frame, mm). */
/** Where the cuticle crosses the nail at `across` (-1 .. 1): flat over the middle, rounding into the sides. */
export function cuticle(n: NailFrame, across: number): number {
  // Reaches its steep part where the lateral folds take over (|across| about 0.9).
  const a = Math.min(1, Math.abs(across) / 0.92);
  return n.base + n.arch * (0.2 * a * a + 0.8 * (1 - Math.sqrt(1 - a * a)));
}

/** The nail plate's thickness, how far its top stands above the finger's own surface at its centre,
 * and how high the fold of skin over its root rises, mm. */
export const NAIL_THICK = 0.42;
export const NAIL_LIFT = 0.1;
const NAIL_FOLD = 0.35;
/** Spacing of a nail's surface tables along it, mm. */
export const NAIL_STEP = 0.25;

/** A nail's table (`ridge`, `drop`) at `u` mm along it. */
export function nailTable(n: NailFrame, t: Float64Array, u: number): number {
  const f = Math.max(0, Math.min(t.length - 1.001, (u - n.u0) / NAIL_STEP));
  const i = Math.floor(f);
  return t[i] + (t[i + 1] - t[i]) * (f - i);
}

/** The plate's half width at `u`, mm: widening from its base to its tip width over the first 80%,
 * quickly at first, so the sides curve out of the cuticle rather than running straight. */
export function nailHalf(n: NailFrame, u: number): number {
  const t = Math.min(1, Math.max(0, (u - n.base) / (0.8 * (n.end - n.base))));
  return n.halfBase + (n.halfTip - n.halfBase) * (1 - (1 - t) * (1 - t));
}

/** Height of the plate's top above the nail frame's axis (mm along `w`) at `u` along it and `a` mm
 * across: the finger's own centre line, a hair above it, arching down toward the edges by `dome` of
 * the finger's own fall; past the bed (`attach`) straight on with a slight droop. */
export function plateTop(n: NailFrame, u: number, a: number): number {
  const uu = bedU(n, u);
  const q = a / nailHalf(n, uu);
  const curl = 0.35 * Math.max(0, u - n.attach) ** 2;
  return plateLine(n, u) + NAIL_LIFT - nailDome(n, uu) * nailTable(n, n.drop, uu) * q * q - curl;
}

/** How much of the finger's fall across the plate it follows at `u`: `dome` over the root, all of it
 * toward the free edge, where the fingertip rounds off and a flatter plate would stand proud. */
export function nailDome(n: NailFrame, u: number): number {
  return n.dome + (1 - n.dome) * sstep(n.base + 0.4 * (n.attach - n.base), n.attach, u);
}

/** `u` held at the end of the bed, eased so the plate's arch never creases where it stops changing. */
export function bedU(n: NailFrame, u: number): number {
  return smin(u, n.attach, 1.5);
}

/** The plate's centre line above the frame's axis at `u`, mm. */
export function plateLine(n: NailFrame, u: number): number {
  return n.curve[0] + n.curve[1] * u + n.curve[2] * u * u;
}

export function nailMask(n: NailFrame, u: number, v: number): { inside: number; fold: number; side: number; along: number; across: number } {
  const along = (u - n.base) / (n.end - n.base);
  const across = v / nailHalf(n, u);
  const ax = Math.abs(across);
  const root = cuticle(n, across);
  const edgeSide = 1 - sstep(0.84, 1.02, ax);
  const edgeRoot = sstep(root - 0.45, root + 0.45, u);
  const inside = edgeSide * edgeRoot * (1 - sstep(n.tip, n.tip + 1, u));
  // The proximal fold rolls over the plate's root: a long slope up from the knuckle, a short lip down.
  const c = root - 0.3;
  const fold = Math.exp(-(((u - c) / (u < c ? 2.2 : 0.9)) ** 2)) * (1 - sstep(0.95, 1.4, ax));
  // The lateral folds' crest over each edge of the plate (the colour follows it).
  const sd = ax - 0.99;
  const side = Math.exp(-((sd / (sd < 0 ? 0.2 : 0.55)) ** 2)) * sstep(root - 1.5, root + 1.5, u) * (1 - sstep(n.attach - 1.5, n.attach + 0.5, u));
  return { inside, fold, side, along, across };
}

export { DIGITS, sstep, smin };
