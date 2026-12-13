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
  /** Distal bone frame, mm. */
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
        this.knuckles.push({ c: pad(-2.5, 3.4), u: bone.u, v: bone.v, w: bone.w, r: [7.0, pinky ? 6.4 : 7.4, 4.8] });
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
      // The nail sits on the back of the distal phalanx.
      const [acrossBase] = sectionAt(dg.sections, last.t0 + L * 0.3);
      const thumb = name === "thumb";
      this.nails.push({
        digit: name,
        a: mm(last.from),
        u: last.u,
        v: last.v,
        w: last.w,
        base: L * (thumb ? 0.2 : 0.24),
        end: L + dg.cap,
        halfBase: acrossBase * (thumb ? 0.6 : 0.62),
        halfTip: across * (thumb ? 0.74 : 0.72),
        arch: thumb ? 3.4 : 2.9,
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
      this.lines.push(line([[s - 9, a], [s * 0.55, a * 0.55 + 4], [12, 6 + a * 0.18]], d === "pinky" ? 0.28 : 0.42, 3.4, "tendon"));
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
    let palm = this.tube(this.meta[0], x, y, z);
    for (let i = 1; i < this.meta.length; i++) palm = smin(palm, this.tube(this.meta[i], x, y, z), 14);
    palm = smin(palm, blob(this.dorsum, x, y, z), 8);
    palm = smin(palm, this.tube(this.wristTube, x, y, z), 15);
    palm = smin(palm, blob(this.hypothenar, x, y, z), 13);
    palm = smin(palm, blob(this.thenar, x, y, z), 14);
    for (const p of this.pads) palm = smin(palm, blob(p, x, y, z), 8);
    for (const k of this.knuckles) palm = smin(palm, blob(k, x, y, z), 5.5);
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
    d = smin(d, thumb, 8);
    if (bed) d += this.nailBed(x, y, z, folds);
    return d - this.relief(x, y, z, d);
  }

  /** One digit alone, its bones blended across the joints (so its neighbours stay apart). */
  private digitOnly(di: number, x: number, y: number, z: number): number {
    let d = Infinity;
    for (const s of this.segs) if (s.digit === di) d = d === Infinity ? this.tube(s, x, y, z) : smin(d, this.tube(s, x, y, z), 1.2);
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

  /** The nail bed sunk into the back of each fingertip, and the folds of skin around it (mm). */
  private nailBed(x: number, y: number, z: number, folds: boolean): number {
    let out = 0;
    for (const n of this.nails) {
      const qx = x - n.a[0];
      const qy = y - n.a[1];
      const qz = z - n.a[2];
      const u = qx * n.u[0] + qy * n.u[1] + qz * n.u[2];
      if (u < n.base - 5 || u > n.end + 3) continue;
      const w = qx * n.w[0] + qy * n.w[1] + qz * n.w[2];
      if (w < 0) continue;
      const v = qx * n.v[0] + qy * n.v[1] + qz * n.v[2];
      const m = nailMask(n, u, v);
      const up = sstep(0.5, 3.5, w);
      // Sunk where the plate lies, raised in a soft fold over its root and along its sides.
      out += NAIL_SINK * m.inside * up;
      // Where the two folds meet at the corners they merge rather than stack.
      if (folds) out -= 0.48 * (1 - (1 - m.fold) * (1 - m.side * 0.9)) * up;
    }
    return out;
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

/** How far the skin sinks under the nail plate, mm. */
export const NAIL_SINK = 0.5;

export function nailMask(n: NailFrame, u: number, v: number): { inside: number; fold: number; side: number; along: number; across: number } {
  const along = (u - n.base) / (n.end - n.base);
  const half = n.halfBase + (n.halfTip - n.halfBase) * sstep(0, 0.7, along);
  const across = v / half;
  const ax = Math.abs(across);
  const root = cuticle(n, across);
  const edgeSide = 1 - sstep(0.84, 1.02, ax);
  const edgeRoot = sstep(root - 0.45, root + 0.45, u);
  const inside = edgeSide * edgeRoot * (1 - sstep(n.end - 4.5, n.end - 1.5, u));
  // The proximal fold rolls over the plate's root: a long slope up from the knuckle, a short lip down.
  const c = root - 0.3;
  const fold = Math.exp(-(((u - c) / (u < c ? 2.2 : 0.75)) ** 2)) * (1 - sstep(0.95, 1.4, ax));
  // The lateral folds: a rounded lip just over each edge of the plate, softer on the outside.
  const sd = ax - 0.98;
  const side = Math.exp(-((sd / (sd < 0 ? 0.13 : 0.3)) ** 2)) * sstep(root - 1.5, root + 1.5, u) * (1 - sstep(n.end - 4.2, n.end - 1.2, u));
  return { inside, fold, side, along, across };
}

export { DIGITS, sstep, smin };
