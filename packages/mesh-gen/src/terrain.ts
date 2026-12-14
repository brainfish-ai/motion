import {
  box,
  deform,
  grid,
  lathe,
  merge,
  poly,
  quadSphere,
  type Poly,
  type V2,
  type V3,
} from "@motion-sdk/scene/model";
import { fbm3, mulberry32, quantizePoly, ridged3 } from "./rng.ts";
import { taperedLimb } from "./organic.ts";

export interface FracturedRidgeOptions {
  /** Base radius (X/Z footprint). */
  radius?: number;
  /** Vertical height. */
  height?: number;
  /** Anisotropic vertical noise stretch (>2 = vertical Shan-shui karst striations). */
  verticalStretch?: number;
  /** Displacement amplitude relative to radius (default 0.36). */
  amplitude?: number;
  /** Optional basalt terrace quantization steps (0 = smooth eroded karst, >0 = stepped basalt). */
  terraces?: number;
  /** Top taper ratio (default 0.42 for dramatic peaked spires). */
  topTaper?: number;
  seed?: number;
  radialSegs?: number;
  heightSegs?: number;
}

/**
 * Vertically fractured, ridged-multifractal karst cliff / basalt sea crag (473 Ink Wash & 534 One-Bit Dither).
 * Replaces polygonal slabs with eroded tapered rock spires and strata fissures.
 */
export function fracturedRidge(o: FracturedRidgeOptions = {}): Poly {
  const R = o.radius ?? 1.8;
  const H = o.height ?? 7.5;
  const vStretch = o.verticalStretch ?? 3.2;
  const amp = o.amplitude ?? 0.38;
  const terraces = o.terraces ?? 0;
  const topTaper = o.topTaper ?? 0.38;
  const seed = o.seed ?? 473;
  const nSeg = o.radialSegs ?? 20;
  const nH = o.heightSegs ?? 16;

  // Build tapered vertical column profile
  const prof: V2[] = [[0, 0]];
  for (let i = 0; i <= nH; i++) {
    const t = i / nH;
    // Broad buttressed base tapering into sharp peak ridge
    const r = R * (1 - Math.pow(t, 1.35) * (1 - topTaper));
    prof.push([Math.max(0.08, r), t * H]);
  }
  prof.push([0, H + R * 0.22]);
  const base = lathe(prof, { segments: nSeg });

  const displaced = deform(base, ([x, y, z]) => {
    const t = Math.max(0, Math.min(1, y / H));
    const rHoriz = Math.hypot(x, z);
    if (rHoriz < 1e-4) return [x, y, z];
    const nx = x / rHoriz;
    const nz = z / rHoriz;

    // Anisotropic ridged multifractal displacement (vertical karst striations!)
    const ridged = ridged3(x * 0.72, (y / vStretch) * 0.72, z * 0.72, 4, seed, 2.2);
    const broad = fbm3(x * 0.38, y * 0.24, z * 0.38, 3, seed + 51);
    let disp = ((ridged - 0.35) * 1.3 + broad * 0.45) * R * amp;
    if (terraces > 0) {
      const stepY = Math.round(t * terraces) / terraces;
      const ledge = (t - stepY) * terraces;
      disp += Math.max(-0.2, Math.min(0.2, ledge)) * R * 0.22;
    }
    // Slight ridge flattening along Z so cliffs layer like ink-wash screens
    const asym = 0.85 + 0.3 * Math.abs(nx);
    // Taper crest into asymmetric jagged pinnacle
    const peakY = t > 0.7 ? (ridged - 0.3) * H * 0.16 * ((t - 0.7) / 0.3) : 0;
    return [x + nx * disp * asym, y + peakY, z + nz * disp * 0.8];
  });

  return quantizePoly(displaced);
}

export interface DrapedClothOptions {
  width?: number;
  height?: number;
  nx?: number;
  ny?: number;
  /** Pin strategy: `"top-corners"` (banner/scroll), `"left-edge"` (streaming scarf), `"top-edge"` (cape/curtain). */
  pin?: "top-corners" | "left-edge" | "top-edge";
  /** Wind vector `[wx, wy, wz]` driving diagonal tension folds & billow. */
  wind?: V3;
  /** Gravity downward pull (default -0.35). */
  gravity?: number;
  /** Number of deterministic Verlet relaxation iterations (default 60). */
  iterations?: number;
  /** Cloth thickness for double-sided solid shell (default 0.03). */
  thickness?: number;
  seed?: number;
}

/**
 * Deterministic offline Verlet-relaxed draped cloth mesh (with real thickness so both
 * sides shade cleanly with ink lines, cel bands, and AO). Ideal for 473 billowing scroll,
 * 449 streaming crimson scarf, 136 knight capes, and 475 draped gown.
 */
export function drapedCloth(o: DrapedClothOptions = {}): Poly {
  const W = o.width ?? 2.8;
  const H = o.height ?? 1.8;
  const nx = o.nx ?? 16;
  const ny = o.ny ?? 10;
  const pin = o.pin ?? "top-corners";
  const wind = o.wind ?? [0.18, 0.08, 0.42];
  const grav = o.gravity ?? -0.32;
  const iters = o.iterations ?? 55;
  const thick = o.thickness ?? 0.03;
  const seed = o.seed ?? 473;

  const cols = nx + 1;
  const rows = ny + 1;
  const count = cols * rows;
  const idx = (i: number, j: number) => j * cols + i;

  const pos: V3[] = new Array(count);
  const prev: V3[] = new Array(count);
  const pinned: boolean[] = new Array(count).fill(false);

  const dx = W / nx;
  const dy = H / ny;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = idx(i, j);
      const x = (i / nx - 0.5) * W;
      const y = (j / ny - 0.5) * H;
      // Small deterministic curl perturbation breaks planar symmetry
      const z = fbm3(x * 1.1, y * 1.1, 0.5, 2, seed) * 0.08;
      pos[k] = [x, y, z];
      prev[k] = [x, y, z];
      if (pin === "top-corners") {
        if (j === ny && (i <= 1 || i >= nx - 1)) pinned[k] = true;
      } else if (pin === "left-edge") {
        if (i === 0) pinned[k] = true;
      } else if (pin === "top-edge") {
        if (j === ny) pinned[k] = true;
      }
    }
  }

  // Structural + shear distance constraints
  const constraints: Array<[number, number, number]> = [];
  const diag = Math.hypot(dx, dy);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = idx(i, j);
      if (i + 1 < cols) constraints.push([k, idx(i + 1, j), dx]);
      if (j + 1 < rows) constraints.push([k, idx(i, j + 1), dy]);
      if (i + 1 < cols && j + 1 < rows) {
        constraints.push([k, idx(i + 1, j + 1), diag]);
        constraints.push([idx(i + 1, j), idx(i, j + 1), diag]);
      }
    }
  }

  const dt2 = 0.018;
  const damping = 0.92;
  for (let step = 0; step < iters; step++) {
    for (let k = 0; k < count; k++) {
      if (pinned[k]) continue;
      const [x, y, z] = pos[k];
      const [px, py, pz] = prev[k];
      const vx = (x - px) * damping;
      const vy = (y - py) * damping;
      const vz = (z - pz) * damping;
      const curl = fbm3(x * 0.9, y * 0.9, z * 0.9 + 0.3, 2, seed + 17);
      const ax = wind[0] * (1 + 0.45 * curl);
      const ay = grav + wind[1] * (1 + 0.3 * curl);
      const az = wind[2] * (0.7 + 0.65 * Math.sin(x * 1.4 + y * 0.9 + curl));
      prev[k] = [x, y, z];
      pos[k] = [x + vx + ax * dt2, y + vy + ay * dt2, z + vz + az * dt2];
    }

    // Constraint relaxation (5 sub-iterations)
    for (let sub = 0; sub < 5; sub++) {
      for (let c = 0; c < constraints.length; c++) {
        const [a, b, rest] = constraints[c];
        const pa = pos[a];
        const pb = pos[b];
        const ex = pb[0] - pa[0];
        const ey = pb[1] - pa[1];
        const ez = pb[2] - pa[2];
        const d = Math.hypot(ex, ey, ez) || 1e-6;
        const diff = (d - rest) / d;
        const pinA = pinned[a];
        const pinB = pinned[b];
        if (pinA && pinB) continue;
        const wa = pinA ? 0 : pinB ? 1 : 0.5;
        const wb = pinB ? 0 : pinA ? 1 : 0.5;
        pa[0] += ex * diff * wa;
        pa[1] += ey * diff * wa;
        pa[2] += ez * diff * wa;
        pb[0] -= ex * diff * wb;
        pb[1] -= ey * diff * wb;
        pb[2] -= ez * diff * wb;
      }
    }
  }

  // Build thin solid double-sided sheet with stitched perimeter
  const p = poly();
  for (let k = 0; k < count; k++) p.verts.push([pos[k][0], pos[k][1], pos[k][2] + thick * 0.5]);
  for (let k = 0; k < count; k++) p.verts.push([pos[k][0], pos[k][1], pos[k][2] - thick * 0.5]);

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = idx(i, j);
      const b = idx(i + 1, j);
      const c = idx(i + 1, j + 1);
      const d = idx(i, j + 1);
      // Front face (+Z)
      p.faces.push([a, b, c, d]);
      // Back face (-Z)
      p.faces.push([count + a, count + d, count + c, count + b]);
    }
  }
  // Stitch 4 perimeter borders
  for (let i = 0; i < nx; i++) {
    const b0 = idx(i, 0);
    const b1 = idx(i + 1, 0);
    p.faces.push([b0, count + b0, count + b1, b1]);
    const t0 = idx(i, ny);
    const t1 = idx(i + 1, ny);
    p.faces.push([t0, t1, count + t1, count + t0]);
  }
  for (let j = 0; j < ny; j++) {
    const l0 = idx(0, j);
    const l1 = idx(0, j + 1);
    p.faces.push([l0, l1, count + l1, count + l0]);
    const r0 = idx(nx, j);
    const r1 = idx(nx, j + 1);
    p.faces.push([r0, count + r0, count + r1, r1]);
  }

  return quantizePoly(p);
}

/**
 * Irregular multi-lobed organic tree crown (535 Isometric Pixel & 271 Tilt-Shift),
 * replacing smooth polygonal spheres with clustered foliage lobes.
 */
export function lobedCrown(o: { radius?: number; lobes?: number; seed?: number } = {}): Poly {
  const R = o.radius ?? 0.9;
  const lobes = o.lobes ?? 7;
  const rand = mulberry32(o.seed ?? 535);
  const parts: Poly[] = [];
  // Central irregular mass
  parts.push(
    deform(quadSphere(R * 0.72, 3), ([x, y, z]) => {
      const n = 1 + fbm3(x * 2.2, y * 2.2, z * 2.2, 2, o.seed ?? 535) * 0.2;
      return [x * n, y * n * 0.88, z * n];
    }),
  );
  for (let i = 0; i < lobes; i++) {
    const ang = (i / lobes) * Math.PI * 2 + rand() * 0.45;
    const elev = (rand() - 0.35) * R * 0.65;
    const dist = R * (0.38 + rand() * 0.28);
    const lr = R * (0.36 + rand() * 0.18);
    const cx = Math.cos(ang) * dist;
    const cz = Math.sin(ang) * dist;
    parts.push(
      deform(quadSphere(lr, 2), ([x, y, z]) => [x + cx, y * 0.82 + elev, z + cz]),
    );
  }
  return quantizePoly(merge(...parts));
}

/**
 * Windswept Chinese mountain pine with gnarled branching trunk and irregular layered
 * flat-topped needle pads (for 473 Ink Wash).
 */
export function windsweptPine(seed = 473): { trunk: Poly; foliage: Poly } {
  const trunkParts: Poly[] = [];
  // Main crooked leaning trunk
  trunkParts.push(
    taperedLimb(
      [
        [0, 0, 0],
        [0.18, 0.85, 0.05],
        [-0.08, 1.75, -0.04],
        [0.34, 2.55, 0.08],
      ],
      [0.18, 0.14, 0.1, 0.055],
      { segments: 8, subdiv: 3 },
    ),
  );
  // Sweeping lateral wind-bent limbs
  const branchSpecs: Array<[V3[], number[]]> = [
    [
      [
        [0.1, 1.15, 0.02],
        [0.72, 1.25, 0.1],
        [1.38, 1.12, 0.04],
      ],
      [0.08, 0.055, 0.025],
    ],
    [
      [
        [-0.04, 1.65, -0.03],
        [-0.68, 1.82, -0.08],
        [-1.18, 1.72, 0.04],
      ],
      [0.075, 0.05, 0.025],
    ],
    [
      [
        [0.2, 2.2, 0.05],
        [0.82, 2.38, -0.05],
        [1.22, 2.32, -0.08],
      ],
      [0.06, 0.04, 0.02],
    ],
  ];
  for (const [pts, rads] of branchSpecs) {
    trunkParts.push(taperedLimb(pts, rads, { segments: 7, subdiv: 3 }));
  }

  // Irregular textured flat-topped needle pads perched on branches
  const foliageParts: Poly[] = [];
  const pads: Array<[V3, V3]> = [
    [[1.18, 1.28, 0.06], [0.76, 0.24, 0.56]],
    [[-0.95, 1.88, 0.0], [0.72, 0.22, 0.52]],
    [[0.86, 2.48, -0.04], [0.68, 0.22, 0.48]],
    [[0.18, 2.74, 0.06], [0.78, 0.26, 0.56]],
    [[0.46, 1.98, 0.14], [0.54, 0.2, 0.42]],
  ];
  pads.forEach(([c, s], i) => {
    foliageParts.push(
      deform(quadSphere(1, 3), ([x, y, z]) => {
        const n = 1 + fbm3(x * 3.2, y * 3.2, z * 3.2, 3, seed + i * 29) * 0.32;
        const flatBot = y < 0 ? y * 0.45 : y;
        return [c[0] + x * s[0] * n, c[1] + flatBot * s[1] * n, c[2] + z * s[2] * n];
      }),
    );
  });

  return {
    trunk: quantizePoly(merge(...trunkParts)),
    foliage: quantizePoly(merge(...foliageParts)),
  };
}

/**
 * Dynamic curling fluid splash ribbon with variable width & organic droplet tips (496 Comic Workshop).
 */
export function curlingSplashRibbon(seed = 496): Poly {
  const parts: Poly[] = [];
  // Main dramatic curling sheet sweeping from paint can up and right over inspector
  parts.push(
    taperedLimb(
      [
        [0, 0, 0],
        [0.42, 0.92, 0.12],
        [1.18, 1.65, 0.26],
        [2.05, 1.92, 0.14],
        [2.85, 1.48, -0.08],
        [3.22, 0.88, -0.18],
      ],
      [0.24, 0.38, 0.46, 0.38, 0.24, 0.07],
      {
        segments: 12,
        subdiv: 4,
        aspect: [1.45, 0.34],
        twist: 0.95,
        profileMod: (t, a) => 1 + 0.18 * Math.sin(a * 3 + t * 8),
      },
    ),
  );
  // Secondary whipping upper crest tendril
  parts.push(
    taperedLimb(
      [
        [0.25, 0.65, 0.05],
        [0.95, 1.55, -0.12],
        [1.75, 2.38, 0.06],
        [2.38, 2.52, 0.18],
      ],
      [0.16, 0.22, 0.15, 0.04],
      { segments: 10, subdiv: 3, aspect: [1.25, 0.42], twist: -0.7 },
    ),
  );
  // Lower opposing splash tongue toward left
  parts.push(
    taperedLimb(
      [
        [-0.08, 0.08, 0.04],
        [-0.58, 0.72, 0.18],
        [-1.12, 1.05, 0.26],
        [-1.48, 0.74, 0.18],
      ],
      [0.18, 0.24, 0.16, 0.05],
      { segments: 9, subdiv: 3, aspect: [1.2, 0.4] },
    ),
  );
  // Instanced-style satellite droplets merged tightly around crest
  const rand = mulberry32(seed);
  for (let i = 0; i < 12; i++) {
    const px = -0.8 + rand() * 4.2;
    const py = 0.65 + rand() * 2.1;
    const pz = (rand() - 0.5) * 0.65;
    const dr = 0.055 + rand() * 0.095;
    parts.push(
      deform(quadSphere(dr, 2), ([x, y, z]) => [x * 1.4 + px, y * 0.85 + py, z + pz]),
    );
  }
  return quantizePoly(merge(...parts));
}

/**
 * Irregular scalloped viscous floor puddle mesh (496 Comic Workshop).
 */
export function irregularPuddle(radius = 2.6, seed = 496): Poly {
  const g = grid(radius * 2, radius * 2, 14, 14);
  // Flatten into XZ plane and shape radial lobed outline
  const p = poly();
  const baseCount = g.verts.length;
  const shapeVert = ([x, y]: V3, yVal: number): V3 => {
    const ang = Math.atan2(y, x);
    const rNorm = Math.hypot(x, y) / radius;
    const lobe =
      0.78 +
      0.22 * Math.sin(ang * 3 + 0.6) +
      0.14 * Math.cos(ang * 5 - 1.1) +
      0.08 * fbm3(Math.cos(ang) * 2, Math.sin(ang) * 2, 0.5, 2, seed);
    const scale = Math.min(1, rNorm) > 0 ? (Math.min(1, rNorm) / Math.max(rNorm, 1e-4)) * lobe : 1;
    const dome = yVal > 0 ? yVal * (1 - Math.min(1, rNorm) * 0.55) : yVal;
    return [x * scale, dome, y * scale];
  };
  for (const v of g.verts) p.verts.push(shapeVert(v, 0.045));
  for (const v of g.verts) p.verts.push(shapeVert(v, 0.0));
  for (const [a, b, c, d] of g.faces) {
    p.faces.push([a, d, c, b]); // +Y top
    p.faces.push([baseCount + a, baseCount + b, baseCount + c, baseCount + d]); // -Y bottom
  }
  return quantizePoly(p);
}
