import {
  add,
  box,
  cross,
  deform,
  dot,
  ellipsoid,
  lathe,
  merge,
  mul,
  norm,
  poly,
  quadSphere,
  sdCapsule,
  sdEllipsoid,
  sdSphere,
  sdSubtract,
  sdUnion,
  sub,
  surfaceNets,
  transform,
  translation,
  weld,
  type Poly,
  type SDF,
  type V2,
  type V3,
} from "@motion-sdk/scene/model";
import { fbm3, quantizePoly, taubinSmooth } from "./rng.ts";

export interface TaperedLimbOptions {
  /** Radial segments around each cross-section (default 12). */
  segments?: number;
  /** Subdivisions between each pair of control points (default 4). */
  subdiv?: number;
  /** Elliptical cross-section aspect ratio `[rxScale, rzScale]` (default `[1, 1]`). */
  aspect?: V2;
  /** Close both ends with rounded dome caps (default true). */
  caps?: boolean;
  /** Optional crease angle hint or cross-section twist in radians across length. */
  twist?: number;
  /** Optional organic bulge/ripple modulation along normalized t in [0, 1]. */
  profileMod?: (t: number, angle: number) => number;
}

function catmullRom(p0: V3, p1: V3, p2: V3, p3: V3, t: number): V3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const c = (a: number, b: number, d: number, e: number) =>
    0.5 *
    (2 * b +
      (-a + d) * t +
      (2 * a - 5 * b + 4 * d - e) * t2 +
      (-a + 3 * b - 3 * d + e) * t3);
  return [c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1]), c(p0[2], p1[2], p2[2], p3[2])];
}

function catmullScalar(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return Math.max(
    0.002,
    0.5 *
      (2 * b +
        (-a + c) * t +
        (2 * a - 5 * b + 4 * c - d) * t2 +
        (-a + 3 * b - 3 * c + d) * t3),
  );
}

/**
 * Sweep an elliptical, smoothly tapered tube along a 3D Catmull-Rom spline with
 * parallel-transport frames (zero sudden twist flips). Ideal for bent limbs,
 * curved fingers, pouring spouts, fork tines, handlebar moustaches & plumes.
 */
export function taperedLimb(points: V3[], radii: number[], o: TaperedLimbOptions = {}): Poly {
  if (points.length < 2) throw new Error("taperedLimb needs at least 2 control points");
  if (radii.length !== points.length) throw new Error("taperedLimb radii must match points length");
  const seg = Math.max(4, o.segments ?? 12);
  const subN = Math.max(1, o.subdiv ?? 4);
  const [ax, az] = o.aspect ?? [1, 1];
  const caps = o.caps ?? true;
  const twist = o.twist ?? 0;

  // Sample spline stations
  const stations: V3[] = [];
  const stationR: number[] = [];
  const last = points.length - 1;
  for (let i = 0; i < last; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(last, i + 2)];
    const r0 = radii[Math.max(0, i - 1)];
    const r1 = radii[i];
    const r2 = radii[i + 1];
    const r3 = radii[Math.min(last, i + 2)];
    const steps = i === last - 1 ? subN : subN - 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / subN;
      stations.push(catmullRom(p0, p1, p2, p3, t));
      stationR.push(catmullScalar(r0, r1, r2, r3, t));
    }
  }

  // Parallel-transport frames along stations
  const nS = stations.length;
  const tangents: V3[] = new Array(nS);
  for (let i = 0; i < nS; i++) {
    const prev = stations[Math.max(0, i - 1)];
    const next = stations[Math.min(nS - 1, i + 1)];
    const d = sub(next, prev);
    tangents[i] = Math.hypot(d[0], d[1], d[2]) > 1e-8 ? norm(d) : [0, 1, 0];
  }
  const refUp: V3 = Math.abs(dot(tangents[0], [0, 1, 0])) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const normals: V3[] = new Array(nS);
  const binormals: V3[] = new Array(nS);
  normals[0] = norm(cross(refUp, tangents[0]));
  binormals[0] = norm(cross(tangents[0], normals[0]));
  for (let i = 1; i < nS; i++) {
    const tPrev = tangents[i - 1];
    const tCur = tangents[i];
    const axis = cross(tPrev, tCur);
    const sinA = Math.hypot(axis[0], axis[1], axis[2]);
    if (sinA < 1e-6) {
      normals[i] = normals[i - 1];
    } else {
      const k = mul(axis, 1 / sinA);
      const cosA = Math.max(-1, Math.min(1, dot(tPrev, tCur)));
      const n0 = normals[i - 1];
      const kxn = cross(k, n0);
      const kdn = dot(k, n0);
      normals[i] = norm(
        add(add(mul(n0, cosA), mul(kxn, sinA)), mul(k, kdn * (1 - cosA))),
      );
    }
    binormals[i] = norm(cross(tCur, normals[i]));
  }

  const p = poly();
  const ringStarts: number[] = [];

  const pushRing = (center: V3, r: number, nVec: V3, bVec: V3, tNorm: number) => {
    const start = p.verts.length;
    ringStarts.push(start);
    const tw = twist * tNorm;
    for (let j = 0; j < seg; j++) {
      const ang = (j / seg) * Math.PI * 2;
      const aTw = ang + tw;
      const mod = o.profileMod ? o.profileMod(tNorm, ang) : 1;
      const cx = Math.cos(aTw) * r * ax * mod;
      const cz = Math.sin(aTw) * r * az * mod;
      p.verts.push(add(center, add(mul(nVec, cx), mul(bVec, cz))));
    }
  };

  if (caps) {
    const t0 = tangents[0];
    const c0 = stations[0];
    const r0 = stationR[0];
    p.verts.push(sub(c0, mul(t0, r0 * 0.72)));
    pushRing(sub(c0, mul(t0, r0 * 0.42)), r0 * 0.74, normals[0], binormals[0], 0);
  }
  for (let i = 0; i < nS; i++) {
    pushRing(stations[i], stationR[i], normals[i], binormals[i], i / Math.max(1, nS - 1));
  }
  if (caps) {
    const tL = tangents[nS - 1];
    const cL = stations[nS - 1];
    const rL = stationR[nS - 1];
    pushRing(add(cL, mul(tL, rL * 0.42)), rL * 0.74, normals[nS - 1], binormals[nS - 1], 1);
    const tipIdx = p.verts.length;
    p.verts.push(add(cL, mul(tL, rL * 0.72)));

    // Start cap fan
    const firstRing = ringStarts[0];
    for (let j = 0; j < seg; j++) {
      const nextJ = (j + 1) % seg;
      p.faces.push([0, firstRing + nextJ, firstRing + j]);
    }
    // End cap fan
    const lastRing = ringStarts[ringStarts.length - 1];
    for (let j = 0; j < seg; j++) {
      const nextJ = (j + 1) % seg;
      p.faces.push([tipIdx, lastRing + j, lastRing + nextJ]);
    }
  }

  for (let r = 0; r < ringStarts.length - 1; r++) {
    const r0 = ringStarts[r];
    const r1 = ringStarts[r + 1];
    for (let j = 0; j < seg; j++) {
      const jn = (j + 1) % seg;
      p.faces.push([r0 + j, r0 + jn, r1 + jn, r1 + j]);
    }
  }

  return quantizePoly(p);
}

export interface SculptSdfOptions {
  min: V3;
  max: V3;
  voxel: number;
  /** Number of shrink-free Taubin smoothing iterations (default 3). */
  smooth?: number;
}

/**
 * Polygonize an SDF with deterministic iso-bias (avoiding exact 0 tie-breaking across CPUs),
 * apply shrink-free Taubin smoothing, and quantize vertices.
 */
export function sculptSdf(f: SDF, o: SculptSdfOptions): Poly {
  const biased: SDF = (x, y, z) => f(x, y, z) + 1.3e-5;
  const raw = surfaceNets(biased, { min: o.min, max: o.max, voxel: o.voxel });
  const sm = o.smooth ?? 3;
  const out = sm > 0 ? taubinSmooth(raw, sm) : raw;
  return quantizePoly(out);
}

export interface SculptedHeadOptions {
  /** Base skull width/height/depth (default `[0.38, 0.48, 0.40]`). */
  size?: V3;
  /** Jaw taper ratio (>1 = broad square strongman chin, <1 = tapered chin/pear). */
  jawWidth?: number;
  /** Cheekbone prominence. */
  cheekWidth?: number;
  /** Nose projection forward (+Z) and vertical length. */
  nose?: [number, number, number];
  /** Eye socket recession depth (0 = smooth, 0.04 = deep orbital sockets). */
  socketDepth?: number;
  /** Brow ridge forward protrusion. */
  brow?: number;
  /** Optional subtle organic asymmetry/clay noise amplitude. */
  noiseAmp?: number;
  seed?: number;
  div?: number;
}

/**
 * Sculpted anatomical head mesh with tapered cranium, cheekbones, brow ridge,
 * recessed eye sockets, integrated nose bridge, and continuous jaw/chin.
 */
export function sculptedHead(o: SculptedHeadOptions = {}): Poly {
  const [rx, ry, rz] = o.size ?? [0.38, 0.48, 0.4];
  const jawW = o.jawWidth ?? 0.78;
  const cheekW = o.cheekWidth ?? 1.06;
  const [noseW, noseH, noseOut] = o.nose ?? [0.06, 0.14, 0.1];
  const sock = o.socketDepth ?? 0.035;
  const brow = o.brow ?? 0.035;
  const noiseAmp = o.noiseAmp ?? 0;
  const seed = o.seed ?? 42;
  const div = o.div ?? 8;

  const base = quadSphere(1, div);
  const sculpted = deform(base, ([nx, ny, nz]) => {
    // Vertical anatomical taper: fuller cranium, sculpted cheekbones, tapered/square jaw
    let sx = rx;
    let sz = rz;
    if (ny < 0) {
      const t = Math.min(1, -ny);
      sx *= 1 + (jawW - 1) * Math.pow(t, 1.35);
      // Chin projects slightly forward on +Z
      sz *= 1 - 0.16 * t + (nz > 0 ? 0.14 * Math.pow(t, 1.6) * nz : 0);
    } else {
      const t = Math.min(1, ny);
      sx *= 1 + (cheekW - 1) * Math.exp(-Math.pow((ny - 0.05) / 0.35, 2));
      // Slight cranium rounding at crown
      sx *= 1 - 0.06 * t * t;
    }

    let x = nx * sx;
    let y = ny * ry;
    let z = nz * sz;

    // Front face landmarks (+Z)
    if (nz > 0.15) {
      const front = Math.pow(nz, 1.4);
      // Recessed orbital eye sockets around (±0.34, +0.12)
      for (const side of [-1, 1]) {
        const dx = (nx - side * 0.34) / 0.24;
        const dy = (ny - 0.1) / 0.18;
        const r2 = dx * dx + dy * dy;
        if (r2 < 2.2) {
          z -= sock * Math.exp(-r2 * 1.4) * front;
        }
      }
      // Brow ridge above sockets
      const by = (ny - 0.26) / 0.13;
      const bx = nx / 0.62;
      z += brow * Math.exp(-(by * by + bx * bx * 0.6)) * front;

      // Integrated nose bridge & tip
      const nX = nx / (noseW / rx + 0.14);
      const nY = (ny + 0.02) / (noseH / ry + 0.22);
      const noseProfile = Math.exp(-(nX * nX * 1.6 + nY * nY * 1.4));
      const tipBoost = ny < 0.04 && ny > -0.22 ? 1.25 : 0.72;
      z += noseOut * noseProfile * tipBoost * front;

      // Subtle cheekbone flare
      for (const side of [-1, 1]) {
        const cx = (nx - side * 0.56) / 0.25;
        const cy = (ny + 0.06) / 0.22;
        const cBump = Math.exp(-(cx * cx + cy * cy));
        x += side * rx * 0.06 * cBump;
        z += rz * 0.05 * cBump * front;
      }

      // Jawline/mouth mound
      const my = (ny + 0.34) / 0.2;
      const mx = nx / 0.36;
      z += rz * 0.07 * Math.exp(-(mx * mx + my * my)) * front;
    }

    // Back of skull taper into occipital curve
    if (nz < -0.2 && ny < -0.15) {
      z *= 0.88;
    }

    if (noiseAmp > 0) {
      const d = fbm3(x * 7, y * 7, z * 7, 3, seed) * noiseAmp;
      x += nx * d;
      y += ny * d;
      z += nz * d;
    }

    return [x, y, z];
  });

  return quantizePoly(sculpted);
}

/**
 * Faceted medieval plate cuirass + flared faulds skirt (for 136 Cel-Shading Duel knights).
 * Built with crisp bevelled vertical sternum ridge and tapered waist.
 */
export function facetedArmorTorso(o: { width?: number; height?: number; depth?: number } = {}): Poly {
  const w = o.width ?? 0.66;
  const h = o.height ?? 0.92;
  const d = o.depth ?? 0.42;
  const profile: V2[] = [
    [0.01, 0.0],
    [w * 0.58, 0.02], // flared faulds hem
    [w * 0.46, h * 0.22], // hip flare
    [w * 0.34, h * 0.42], // narrow armored waist
    [w * 0.48, h * 0.68], // ribcage swell
    [w * 0.56, h * 0.88], // broad shoulder chest
    [w * 0.34, h * 0.99], // gorget collar
    [0.01, h],
  ];
  const base = lathe(profile, { segments: 10 });
  return quantizePoly(
    deform(base, ([x, y, z]) => {
      // Flatten depth & sharpen front breastplate central ridge (+Z)
      const zScaled = z * (d / w);
      const ridge = z > 0 && y > h * 0.38 ? (1 - Math.min(1, Math.abs(x) / (w * 0.5))) * 0.09 : 0;
      const backFlat = z < 0 ? 0.85 : 1.0;
      return [x, y, zScaled * backFlat + ridge];
    }),
  );
}

/**
 * Pointed medieval close-helm / sallet with angular prow visor and brow ridge.
 */
export function facetedKnightHelm(o: { radius?: number } = {}): Poly {
  const r = o.radius ?? 0.27;
  const base = quadSphere(r, 4);
  return quantizePoly(
    deform(base, ([x, y, z]) => {
      let ox = x * 0.92;
      let oy = y * 1.12;
      let oz = z * 1.08;
      // Angular pointed front visor prow (+Z)
      if (z > 0) {
        const prow = Math.max(0, 1 - Math.abs(x) / (r * 0.88));
        oz += prow * r * 0.42 * (1 - Math.abs(y) / (r * 1.3));
      }
      // Flared rear neck guard (-Z, low Y)
      if (z < 0 && y < -r * 0.15) {
        oz -= (-y / r) * r * 0.35;
        ox *= 1.12;
      }
      // Top cranial crest ridge
      if (y > r * 0.45) {
        oy += Math.max(0, 1 - Math.abs(x) / (r * 0.35)) * r * 0.18;
      }
      return [ox, oy, oz];
    }),
  );
}

/**
 * Articulated sculpted hand with curved rounded palm and 4 tapered jointed fingers + thumb.
 * Ideal for 470 Risograph (close-up hand on headphones), 227 Low-Poly Feast, and 475/496 characters.
 */
export function sculptedHand(o: { scale?: number; curl?: number; thumbOut?: boolean } = {}): Poly {
  const s = o.scale ?? 1;
  const curl = o.curl ?? 0.25;
  const parts: Poly[] = [];

  // Tapered sculptural palm (wrist -> knuckles)
  const palm = deform(box([0.62 * s, 0.72 * s, 0.24 * s], { div: [3, 3, 2] }), ([x, y, z]) => {
    const t = (y / (0.36 * s) + 1) * 0.5; // 0=wrist, 1=knuckles
    const wScale = 0.74 + 0.34 * t;
    const round = 1 - 0.18 * Math.pow(Math.abs(x) / (0.31 * s), 2);
    return [x * wScale, y, z * round * (0.9 + 0.15 * Math.sin(t * Math.PI))];
  });
  parts.push(palm);

  // Tapered wrist stem
  parts.push(
    taperedLimb(
      [
        [0, -0.95 * s, -0.02 * s],
        [0, -0.58 * s, 0],
        [0, -0.28 * s, 0],
      ],
      [0.24 * s, 0.22 * s, 0.25 * s],
      { segments: 10, subdiv: 3, aspect: [1.15, 0.65] },
    ),
  );

  // Four articulated rounded fingers with subtle knuckle swell & curve
  const fingers: Array<[number, number, number, number]> = [
    [-0.23, 0.68, 0.068, 0.08], // index
    [-0.08, 0.78, 0.072, 0.02], // middle
    [0.08, 0.74, 0.068, -0.04], // ring
    [0.22, 0.58, 0.058, -0.1], // pinky
  ];
  for (const [fx, len, r, splay] of fingers) {
    const pts: V3[] = [
      [fx * s, 0.32 * s, 0],
      [(fx + splay * 0.35) * s, (0.32 + len * 0.36) * s, curl * 0.12 * s],
      [(fx + splay * 0.72) * s, (0.32 + len * 0.72) * s, curl * 0.32 * s],
      [(fx + splay) * s, (0.32 + len) * s, curl * 0.56 * s],
    ];
    parts.push(
      taperedLimb(pts, [r * s, r * 0.94 * s, r * 0.84 * s, r * 0.66 * s], {
        segments: 10,
        subdiv: 3,
        aspect: [0.95, 0.85],
      }),
    );
  }

  if (o.thumbOut !== false) {
    parts.push(
      taperedLimb(
        [
          [-0.28 * s, -0.08 * s, 0.04 * s],
          [-0.46 * s, 0.12 * s, 0.12 * s],
          [-0.54 * s, 0.34 * s, 0.2 * s],
        ],
        [0.09 * s, 0.076 * s, 0.062 * s],
        { segments: 9, subdiv: 3 },
      ),
    );
  }

  return quantizePoly(merge(...parts));
}

/**
 * Smoothly blended SDF Atlantic puffin body (teardrop torso, distinct neck/shoulders,
 * tucked wing flanks & pointed tail — for 534 One-Bit Dither).
 */
export function sculptedPuffinBody(): Poly {
  const torso = sdEllipsoid([0, 0.58, 0], [0.34, 0.52, 0.3]);
  const chest = sdEllipsoid([0.1, 0.62, 0], [0.24, 0.38, 0.25]);
  const neck = sdCapsule([0.04, 0.96, 0], [0.1, 1.24, 0], 0.19, 0.16);
  const head = sdEllipsoid([0.14, 1.32, 0], [0.22, 0.21, 0.19]);
  const tail = sdCapsule([-0.14, 0.34, 0], [-0.46, 0.12, 0], 0.14, 0.045);
  const body = sdUnion(0.11, torso, chest, neck, head, tail);
  return sculptSdf(body, {
    min: [-0.62, 0.0, -0.45],
    max: [0.5, 1.62, 0.45],
    voxel: 0.065,
    smooth: 4,
  });
}

/**
 * Sculpted segmented triangular puffin beak with hooked tip.
 */
export function sculptedPuffinBeak(): Poly {
  const base = box([0.36, 0.22, 0.13], { div: [4, 3, 2] });
  return quantizePoly(
    deform(base, ([x, y, z]) => {
      const t = (x / 0.18 + 1) * 0.5; // 0=face base, 1=hooked tip
      const hScale = Math.pow(Math.max(0.08, 1 - t * 0.86), 0.72);
      const wScale = Math.max(0.16, 1 - t * 0.82);
      const hookY = -t * t * 0.075;
      // Subtle transverse beak grooves
      const groove = Math.sin(t * Math.PI * 5) * 0.008 * (1 - t * 0.4);
      return [x + 0.18, y * hScale + hookY, z * wScale + Math.sign(z) * groove];
    }),
  );
}

/**
 * Sculpted SDF strongman torso (exaggerated V-taper chest, defined pecs, lats, narrow waist)
 * for 370 Claymation.
 */
export function sculptedStrongmanTorso(): Poly {
  const chest = sdEllipsoid([0, 0.84, 0.04], [0.88, 0.54, 0.46]);
  const pecL = sdEllipsoid([-0.34, 0.86, 0.3], [0.34, 0.26, 0.24]);
  const pecR = sdEllipsoid([0.34, 0.86, 0.3], [0.34, 0.26, 0.24]);
  const trapL = sdCapsule([-0.68, 1.06, -0.02], [-0.14, 1.38, -0.02], 0.26, 0.2);
  const trapR = sdCapsule([0.68, 1.06, -0.02], [0.14, 1.38, -0.02], 0.26, 0.2);
  const abs = sdEllipsoid([0, 0.28, 0.04], [0.58, 0.44, 0.38]);
  const waist = sdEllipsoid([0, -0.18, 0], [0.5, 0.34, 0.35]);
  const neck = sdCapsule([0, 1.24, 0.02], [0, 1.54, 0.04], 0.26, 0.22);
  const combined = sdUnion(0.16, chest, pecL, pecR, trapL, trapR, abs, waist, neck);
  return sculptSdf(combined, {
    min: [-1.1, -0.58, -0.58],
    max: [1.1, 1.72, 0.64],
    voxel: 0.095,
    smooth: 3,
  });
}

/**
 * Sculpted SDF strongman flexed upper arm + deltoid + bicep peak (370 Claymation).
 */
export function sculptedStrongmanArm(): Poly {
  const delt = sdSphere([0, 0.04, 0], 0.36);
  const bicep = sdEllipsoid([0.46, 0.14, 0.04], [0.4, 0.32, 0.28]);
  const tricep = sdEllipsoid([0.44, -0.1, -0.06], [0.36, 0.22, 0.22]);
  const elbow = sdSphere([0.86, 0.0, 0], 0.23);
  const arm = sdUnion(0.12, delt, bicep, tricep, elbow);
  return sculptSdf(arm, {
    min: [-0.44, -0.44, -0.42],
    max: [1.16, 0.54, 0.42],
    voxel: 0.072,
    smooth: 3,
  });
}

/**
 * Sculpted chunky squared strongman fist with knuckled ridge (370 Claymation).
 */
export function sculptedFist(scale = 1): Poly {
  const palm = sdEllipsoid([0, 0, 0], [0.22 * scale, 0.21 * scale, 0.19 * scale]);
  const k1 = sdSphere([-0.13 * scale, 0.16 * scale, 0.1 * scale], 0.085 * scale);
  const k2 = sdSphere([-0.04 * scale, 0.18 * scale, 0.11 * scale], 0.09 * scale);
  const k3 = sdSphere([0.05 * scale, 0.17 * scale, 0.11 * scale], 0.088 * scale);
  const k4 = sdSphere([0.14 * scale, 0.15 * scale, 0.09 * scale], 0.08 * scale);
  const thumb = sdCapsule([-0.22 * scale, -0.04 * scale, 0.06 * scale], [0.02 * scale, 0.06 * scale, 0.22 * scale], 0.075 * scale, 0.065 * scale);
  const f = sdUnion(0.05 * scale, palm, k1, k2, k3, k4, thumb);
  return sculptSdf(f, {
    min: [-0.36 * scale, -0.3 * scale, -0.28 * scale],
    max: [0.34 * scale, 0.34 * scale, 0.36 * scale],
    voxel: 0.048 * scale,
    smooth: 2,
  });
}

/**
 * Elongated asymmetrical faceted roast turkey carcass with breast keel & hip cavities (227 Low-Poly Feast).
 */
export function facetedRoastTurkey(): Poly {
  const base = quadSphere(1, 3);
  return quantizePoly(
    deform(base, ([x, y, z]) => {
      let ox = x * 1.18;
      let oy = y * 0.64;
      let oz = z * 0.68;
      // Taper tail end (-X) and broaden breast (+X)
      const frontT = (x + 1) * 0.5;
      oy *= 0.72 + 0.42 * frontT;
      oz *= 0.78 + 0.3 * Math.sin(frontT * Math.PI);
      // Pronounced crisp breastbone keel along top center (+Y, z≈0)
      if (y > 0.1) {
        const keel = Math.max(0, 1 - Math.abs(z) / 0.55) * (0.4 + 0.6 * frontT);
        oy += keel * 0.18;
      }
      // Flattened roasting underside
      if (y < -0.2) oy *= 0.72;
      // Subtle low-poly angular surface asymmetry
      const j = fbm3(x * 3.1, y * 3.1, z * 3.1, 2, 227) * 0.08;
      return [ox + j, oy + j * 0.6, oz + j * 0.7];
    }),
  );
}

/**
 * Sculpted feline head with wide tapered cheeks, projecting muzzle bridge, recessed orbital
 * eye sockets, rounded chin, and wide spread ears (533 Colour ASCII).
 */
export function sculptedCatHead(): Poly {
  const skull = sdEllipsoid([0, 0.08, -0.05], [0.96, 0.88, 0.86]);
  const cheekL = sdEllipsoid([-0.58, -0.14, 0.24], [0.46, 0.38, 0.42]);
  const cheekR = sdEllipsoid([0.58, -0.14, 0.24], [0.46, 0.38, 0.42]);
  const muzzle = sdEllipsoid([0, -0.24, 0.74], [0.38, 0.28, 0.36]);
  const bridge = sdCapsule([0, 0.16, 0.58], [0, -0.14, 0.92], 0.22, 0.16);
  const chin = sdEllipsoid([0, -0.56, 0.58], [0.24, 0.18, 0.24]);
  const browL = sdEllipsoid([-0.38, 0.38, 0.58], [0.28, 0.16, 0.2]);
  const browR = sdEllipsoid([0.38, 0.38, 0.58], [0.28, 0.16, 0.2]);
  const eyeCutL = sdEllipsoid([-0.4, 0.04, 0.84], [0.26, 0.22, 0.24]);
  const eyeCutR = sdEllipsoid([0.4, 0.04, 0.84], [0.26, 0.22, 0.24]);
  const headBase = sdUnion(0.18, skull, cheekL, cheekR, muzzle, bridge, chin, browL, browR);
  const withSockets = sdSubtract(sdSubtract(headBase, eyeCutL, 0.06), eyeCutR, 0.06);
  return sculptSdf(withSockets, {
    min: [-1.22, -0.92, -1.08],
    max: [1.22, 1.12, 1.24],
    voxel: 0.1,
    smooth: 3,
  });
}

/** Wide curved feline ear shell (left or right). */
export function sculptedCatEar(side: -1 | 1): Poly {
  const base = box([0.62, 0.86, 0.22], { div: [4, 5, 2] });
  return quantizePoly(
    deform(base, ([x, y, z]) => {
      const t = (y / 0.43 + 1) * 0.5; // 0=base, 1=tip
      const taper = Math.max(0.12, 1 - Math.pow(t, 1.15) * 0.88);
      const scoop = z > 0 ? -Math.max(0, 1 - Math.abs(x) / 0.24) * 0.1 * (1 - t * 0.4) : 0;
      const tiltX = side * t * 0.24;
      const curlZ = -t * t * 0.1;
      return [x * taper + tiltX, y, z * (0.65 + 0.35 * (1 - t)) + scoop + curlZ];
    }),
  );
}
