import type { Poly, V2, V3 } from "../model/index.ts";
import {
  Surface,
  add,
  catmullRom,
  clamp,
  extrude,
  lathe,
  lerp1,
  loft,
  merge,
  mirrorX,
  mul,
  patch,
  ribbon,
  roundedRect,
  sweep,
  transform,
  translation,
  axisAngle,
  mat4Mul,
  box,
} from "../model/index.ts";
import type { Part } from "./part.ts";
import { part } from "./part.ts";

export interface SedanOptions {
  /** `sedan` (notchback with a boot) or `wagon` (roof runs to a near-vertical tailgate). */
  style?: "sedan" | "wagon";
  length?: number;
  width?: number;
  /** Roof height above the ground. */
  height?: number;
  wheelRadius?: number;
  /** Front axle to rear axle. */
  wheelbase?: number;
  /** Stations along the body: more is smoother and heavier (default 72). */
  detail?: number;
}

export interface Vehicle {
  parts: Part[];
  /** Wheel centres (front-left, front-right, rear-left, rear-right): handy for steering, spin or splashes. */
  wheels: V3[];
  length: number;
  width: number;
  height: number;
}

const piecewise = (pts: [number, number][]) => (s: number): number => {
  if (s <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++)
    if (s <= pts[i][0]) return lerp1(pts[i - 1][1], pts[i][1], (s - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0] || 1));
  return pts[pts.length - 1][1];
};

function blur(f: (s: number) => number, w: number): (s: number) => number {
  const taps = [-2, -1, 0, 1, 2].map((k) => k / 2);
  const wt = [1, 4, 6, 4, 1];
  return (s) => taps.reduce((a, k, i) => a + wt[i] * f(clamp(s + k * w, 0, 1)), 0) / 16;
}

/**
 * A three-box saloon or station wagon, built the way a modeller would:
 * a body lofted through cross-sections (plan, belt line, tumblehome and roof
 * from smooth curves), wheel arches cut with a boolean, and glass, lamps,
 * trim, panel gaps, bumpers, mirrors and handles laid onto the body's own
 * surface so they follow its curvature. Faces -z, sits on y = 0, centred on
 * the origin. Roles: `paint`, `glass`, `trim` (black plastic), `chrome`,
 * `tyre`, `rim`, `headlight`, `taillight`, `plate`, `underbody`.
 */
export function sedan(o: SedanOptions = {}): Vehicle {
  const wagon = o.style === "wagon";
  const L = o.length ?? 4.5;
  const W = o.width ?? 1.7;
  const H = o.height ?? 1.38;
  const WR = o.wheelRadius ?? 0.31;
  const WB = o.wheelbase ?? 2.6;
  const S = Math.max(40, o.detail ?? 72);
  const RING = 64;
  const HALF = 32;

  // Stations: dense at both ends for the rounded plan, even in the middle.
  const sv = Array.from({ length: S }, (_, i) => {
    const t = i / (S - 1);
    return 0.55 * t + 0.45 * (0.5 - 0.5 * Math.cos(Math.PI * t));
  });
  const stationAt = (s: number): number => {
    let i = 0;
    while (i < S - 2 && sv[i + 1] < s) i++;
    return i + (s - sv[i]) / (sv[i + 1] - sv[i] || 1);
  };

  const beltY = piecewise([[0, 0.72], [0.05, 0.8], [0.3, 0.885], [0.7, 0.925], [0.95, 0.93], [1, 0.86]]);
  const roofFront = 0.405;
  const roofRear = wagon ? 0.895 : 0.675;
  const rearBase = wagon ? 0.94 : 0.805;
  const cabinTop = piecewise([[0, 0], [0.29, 0], [roofFront, H], [roofRear, H], [rearBase, 0], [1, 0]]);
  const topY = blur((s) => Math.max(beltY(s), cabinTop(s)), 0.01);
  const plan = (u: number) => Math.pow(Math.max(0, 1 - Math.abs(u) ** 18), 0.3);
  const halfW = (s: number) => (W / 2) * plan(2 * s - 1) * (1 - 0.03 * (2 * s - 1) ** 2);
  const bottom = (s: number) => 0.27 + 0.1 * Math.abs(2 * s - 1) ** 5;
  const zOf = (s: number) => -L / 2 + s * L;
  const axleF = -WB / 2;
  const axleR = WB / 2;
  const archR = WR + 0.08;
  const wheelY = WR;
  const wheelX = W / 2 - 0.1;

  const ringAt = (s: number): V3[] => {
    const hw = halfW(s);
    const yb = bottom(s);
    const belt = beltY(s);
    const top = topY(s);
    const c = clamp((top - belt) / (H - belt), 0, 1);
    const crown = 0.03 - 0.015 * c;
    // The wheel arch: where a wheel is, the lower edge of the side rises in a circle.
    const z0 = zOf(s);
    let arch = 0;
    for (const az of [axleF, axleR]) {
      const dz = Math.abs(z0 - az);
      if (dz < archR) arch = Math.max(arch, wheelY + Math.sqrt(archR * archR - dz * dz));
    }
    const a = arch > 0 ? 1 : 0;
    const y2 = Math.max(yb + 0.05, arch > 0 ? arch - 0.03 : 0);
    const y3 = Math.max(yb + 0.3 * (belt - yb), arch > 0 ? arch + 0.03 : 0);
    const y4 = Math.max(yb + 0.72 * (belt - yb), y3 + 0.07);
    const ctrl: V2[] = [
      [0, yb],
      [0.6 * hw, yb],
      [lerp1(0.9, 0.8, a) * hw, y2],
      [lerp1(1, 0.98, a) * hw, y3],
      [hw, y4],
      [lerp1(0.965, 0.945, c) * hw, belt],
      [lerp1(0.9, 0.88, c) * hw, lerp1(belt + 0.008, belt + (top - belt) * 0.55, c)],
      [lerp1(0.66, 0.78, c) * hw, top + crown * 0.5 - 0.025 * c],
      [0, top + crown],
    ];
    const half = catmullRom(ctrl, { samples: 4 });
    const z = zOf(s);
    const right = half.map(([x, y]) => [Math.max(0, x), y, z] as V3);
    const left = half.slice(1, -1).reverse().map(([x, y]) => [-Math.max(0, x), y, z] as V3);
    return [...right, ...left];
  };

  const rings = sv.map(ringAt);
  const surf = new Surface(rings, true);
  // Anything on the body faces away from the middle of the car.
  const spine = (): V3 => [0, 0.65, 0];
  const P = (s: number, r: number, lift = 0): V3 => {
    const si = stationAt(s);
    return add(surf.at(si, r), mul(surf.normal(si, r, spine), lift));
  };
  const wpatch = (region: (u: number, v: number) => [number, number], lift: number, nu = 12, nv = 8): Poly =>
    patch(
      surf,
      spine,
      (u, v) => {
        const [s, r] = region(u, v);
        return [stationAt(s), r];
      },
      { nu, nv, lift },
    );
  const wribbon = (curve: [number, number][], width: number, lift = 0.002): Poly =>
    ribbon(surf, spine, curve.map(([s, r]) => [stationAt(s), r] as [number, number]), width, lift);
  const sym = (p: Poly): Poly => mirrorX(p, { weldSeam: false });

  const parts: Part[] = [];
  parts.push(part("body", "paint", loft(rings, { caps: true }), { crease: 60 }));

  // ---- Glass (laid on the body) with black surrounds under it ----
  const pillarFront = (v: number) => lerp1(0.3, 0.4, v);
  const rearTop = wagon ? 0.87 : 0.68;
  const rearBot = wagon ? 0.885 : 0.775;
  const sideWindow = (s0f: (v: number) => number, s1f: (v: number) => number, lift: number, grow = 0): Poly =>
    wpatch((u, v) => [lerp1(s0f(v) - grow, s1f(v) + grow, u), lerp1(21.3 - grow * 30, 27.2 + grow * 30, v)], lift, 10, 7);
  parts.push(
    part(
      "glass_side",
      "glass",
      sym(merge(sideWindow((v) => pillarFront(v) + 0.012, () => 0.535, 0.007), sideWindow(() => 0.552, (v) => lerp1(rearBot, rearTop, v) - 0.004, 0.007))),
      { crease: 80 },
    ),
  );
  parts.push(part("window_frame", "trim", sym(sideWindow((v) => pillarFront(v) + 0.012, (v) => lerp1(rearBot, rearTop, v) - 0.004, 0.0035, 0.01)), { crease: 80 }));
  const windshield = (lift: number, grow: number): Poly =>
    wpatch(
      (u, v) => {
        const w = lerp1(4.7, 4.1, v) + grow * 30;
        return [lerp1(0.288 - grow, roofFront - 0.004 + grow, v), lerp1(HALF - w, HALF + w, u)];
      },
      lift,
      14,
      6,
    );
  const rearGlass = (lift: number, grow: number): Poly =>
    wpatch(
      (u, v) => {
        const w = lerp1(wagon ? 4.2 : 4.5, wagon ? 4.2 : 3.9, v) + grow * 30;
        return [lerp1(rearBase - 0.006 + grow, roofRear + 0.004 - grow, v), lerp1(HALF - w, HALF + w, u)];
      },
      lift,
      14,
      6,
    );
  parts.push(part("glass_front", "glass", windshield(0.007, 0), { crease: 80 }));
  parts.push(part("glass_rear", "glass", rearGlass(0.007, 0), { crease: 80 }));
  parts.push(part("frame_front", "trim", windshield(0.0035, 0.01), { crease: 80 }));
  parts.push(part("frame_rear", "trim", rearGlass(0.0035, 0.01), { crease: 80 }));

  // ---- Panel gaps and sills ----
  const line = (s: number, r0: number, r1: number, n = 12): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [s, lerp1(r0, r1, i / n)]);
  const sideGaps = merge(...[0.3, 0.543, 0.785].map((s) => wribbon(line(s, 3.4, 21, 14), 0.005, 0.002)));
  const across = (s: number): [number, number][] => Array.from({ length: 41 }, (_, i) => [s, lerp1(HALF - 20, HALF + 20, i / 40)] as [number, number]);
  parts.push(part("panel_gaps", "trim", merge(sym(sideGaps), wribbon(across(0.27), 0.005, 0.002), wribbon(across(wagon ? 0.95 : 0.83), 0.005, 0.002)), { crease: 80 }));
  const sill = wribbon(Array.from({ length: 24 }, (_, i) => [lerp1(0.3, 0.76, i / 23), 3.2] as [number, number]), 0.09, 0.003);
  parts.push(part("sills", "trim", sym(sill), { crease: 80 }));

  // ---- Bumpers, lamps and grille on the end faces ----
  // Where the nose (or tail) is at height-independent `x`: its z and the yaw of the surface there.
  const endAt = (x: number, front: boolean): { z: number; yaw: number } => {
    const at = (xx: number): number => {
      let lo = 0;
      let hi = 0.2;
      for (let i = 0; i < 24; i++) {
        const m = (lo + hi) / 2;
        const sx = front ? m : 1 - m;
        if (halfW(sx) * 0.985 < xx) lo = m;
        else hi = m;
      }
      return zOf(front ? lo : 1 - lo);
    };
    const e = 0.04;
    const z = at(Math.abs(x));
    const slope = (at(Math.abs(x) + e) - at(Math.max(0, Math.abs(x) - e))) / (2 * e);
    return { z, yaw: -Math.atan(slope * Math.sign(x || 1)) };
  };
  const lens = (w: number, h: number, r: number, depth: number, x: number, y: number, front: boolean): Poly => {
    const { z, yaw } = endAt(x, front);
    const shape = extrude(roundedRect(w, h, r, 3), depth, { bevel: depth * 0.35, bevelSegments: 2, center: true });
    return transform(shape, mat4Mul(translation([x, y, z + (front ? 0.004 : -0.004)]), axisAngle([0, 1, 0], yaw)));
  };
  const bandAround = (front: boolean, y: number, h: number, thick: number, reach: number): Poly => {
    const pts: V3[] = [];
    const right: V3[] = [];
    for (let i = 0; i < S; i++) {
      const s = sv[front ? i : S - 1 - i];
      if ((front ? s : 1 - s) > reach) break;
      const hw = halfW(s) * 0.985 + thick * 0.2;
      right.push([hw, y, zOf(s)]);
    }
    // Walk from the side forward round the corner to the centre, then back out on the other side.
    right.reverse();
    const centre = right[right.length - 1];
    pts.push(...right, ...right.slice(0, -1).reverse().map(([x, yy, z]) => [-x, yy, z] as V3));
    void centre;
    const prof: V2[] = roundedRect(h, thick, thick * 0.4, 2);
    return sweep(prof, pts, { up: [0, 1, 0], caps: true });
  };
  parts.push(part("bumpers", "trim", merge(bandAround(true, 0.45, 0.2, 0.06, 0.14), bandAround(false, 0.47, 0.2, 0.06, 0.14)), { crease: 70 }));
  const headlamp = merge(lens(0.4, 0.13, 0.03, 0.04, 0.58, 0.72, true), lens(0.4, 0.13, 0.03, 0.04, -0.58, 0.72, true));
  const tailW = wagon ? 0.14 : 0.4;
  const tailH = wagon ? 0.46 : 0.13;
  const tailY = wagon ? 0.82 : 0.84;
  const tailLamp = merge(lens(tailW, tailH, 0.03, 0.04, 0.68, tailY, false), lens(tailW, tailH, 0.03, 0.04, -0.68, tailY, false));
  parts.push(part("headlights", "headlight", headlamp, { crease: 80 }));
  parts.push(part("taillights", "taillight", tailLamp, { crease: 80 }));
  const grilleBars = merge(...[0, 1, 2, 3].map((i) => lens(0.5, 0.018, 0.006, 0.02, 0, 0.62 + i * 0.035, true)));
  parts.push(part("grille", "trim", grilleBars, { crease: 80 }));

  // ---- Mirrors, handles, plates, exhaust ----
  const mp = P(0.345, 22.4, 0);
  parts.push(part("mirrors", "paint", sym(transform(box([0.17, 0.1, 0.07], { div: 2 }), translation([mp[0] + 0.1, mp[1] + 0.05, mp[2] + 0.05]))), { crease: 80 }));
  const handle = (s: number): Poly => {
    const p = P(s, 17.2, 0.012);
    return transform(extrude(roundedRect(0.14, 0.028, 0.012, 3), 0.014, { bevel: 0.004, bevelSegments: 2, center: true }), mat4Mul(translation(p), axisAngle([0, 1, 0], Math.PI / 2)));
  };
  parts.push(part("handles", "chrome", sym(merge(handle(0.48), handle(0.66))), { crease: 60 }));
  const plateMesh = () => extrude(roundedRect(0.52, 0.12, 0.01, 2), 0.01, { center: true });
  parts.push(part("plate_rear", "plate", transform(plateMesh(), translation([0, wagon ? 0.6 : 0.74, L / 2 - 0.04])), { crease: 60 }));
  parts.push(part("plate_front", "plate", transform(plateMesh(), translation([0, 0.5, -L / 2 + 0.04])), { crease: 60 }));
  parts.push(
    part(
      "exhaust",
      "chrome",
      transform(lathe([[0.03, 0], [0.03, 0.2], [0.024, 0.2], [0.024, 0]], { segments: 14 }), mat4Mul(translation([0.5, 0.3, L / 2 - 0.08]), axisAngle([1, 0, 0], Math.PI / 2))),
      { crease: 80 },
    ),
  );

  // ---- Wheels: tyre and rim as separate parts, placed four times ----
  const ww = 0.195;
  const bead = 0.16;
  const prof: V2[] = [
    [bead, -ww / 2 + 0.005],
    [bead + 0.02, -ww / 2],
    [WR - 0.045, -ww / 2 + 0.006],
    [WR - 0.012, -ww / 2 + 0.032],
    [WR, -ww / 2 + 0.06],
    ...Array.from({ length: 9 }, (_, i) => [WR + (i % 2 === 1 ? -0.0045 : 0), lerp1(-ww / 2 + 0.07, ww / 2 - 0.07, i / 8)] as V2),
    [WR, ww / 2 - 0.06],
    [WR - 0.012, ww / 2 - 0.032],
    [WR - 0.045, ww / 2 - 0.006],
    [bead + 0.02, ww / 2],
    [bead, ww / 2 - 0.005],
  ];
  const tyre = lathe(prof, { segments: 36 });
  const rimProfile: V2[] = [[0.0, ww / 2 - 0.045], [0.07, ww / 2 - 0.04], [0.12, ww / 2 - 0.02], [bead + 0.012, ww / 2 - 0.01], [bead + 0.012, -ww / 2 + 0.01], [0.12, -ww / 2 + 0.03], [0.05, -ww / 2 + 0.04], [0.0, -ww / 2 + 0.04]];
  const rim = lathe(rimProfile, { segments: 24 });
  const spokes: Poly[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const spoke = extrude([[0.04, -0.018], [bead, -0.027], [bead, 0.027], [0.04, 0.018]], 0.03, { bevel: 0.006, bevelSegments: 1, center: true });
    // Lay the spoke in the wheel plane (XZ before the axle turn), thin along Y.
    spokes.push(transform(spoke, mat4Mul(axisAngle([0, 1, 0], a), mat4Mul(axisAngle([0, 0, 1], Math.PI / 2), axisAngle([0, 1, 0], Math.PI / 2)))));
  }
  const wheelAxle = (poly: Poly) => poly;
  const hub = lathe([[0, ww / 2 - 0.03], [0.045, ww / 2 - 0.03], [0.045, ww / 2 - 0.05], [0, ww / 2 - 0.05]], { segments: 14 });
  const disc = lathe([[0.05, 0.03], [0.135, 0.03], [0.135, 0.012], [0.05, 0.012]], { segments: 28 });
  const wheelPlaces: Part["at"] = [
    { position: [-wheelX + 0.0, wheelY, axleF], rotation: [0, 0, 90] },
    { position: [wheelX, wheelY, axleF], rotation: [0, 0, -90] },
    { position: [-wheelX, wheelY, axleR], rotation: [0, 0, 90] },
    { position: [wheelX, wheelY, axleR], rotation: [0, 0, -90] },
  ];
  parts.push(part("tyre", "tyre", wheelAxle(tyre), { at: wheelPlaces, crease: 60 }));
  parts.push(part("rim", "rim", merge(rim, hub, ...spokes.map((s) => s)), { at: wheelPlaces, crease: 50 }));
  parts.push(part("brake", "underbody", disc, { at: wheelPlaces, crease: 60 }));

  return {
    parts,
    wheels: [
      [-wheelX, wheelY, axleF],
      [wheelX, wheelY, axleF],
      [-wheelX, wheelY, axleR],
      [wheelX, wheelY, axleR],
    ],
    length: L,
    width: W,
    height: H,
  };
}
