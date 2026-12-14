import {
  box,
  deform,
  lathe,
  merge,
  poly,
  transform,
  translation,
  weld,
  type Poly,
  type V2,
  type V3,
} from "@motion-sdk/scene/model";
import { quantizePoly } from "./rng.ts";

export interface RoundedBoxVehicleOptions {
  /** Length along Z, width along X, body height along Y. */
  length?: number;
  width?: number;
  height?: number;
  /** Number of side window bays (default 5). */
  sideBays?: number;
  /** Corner rounding radius (default 0.24). */
  cornerRadius?: number;
  /** Wall thickness around recessed window apertures (default 0.14). */
  wallThick?: number;
}

/**
 * Rounded-corner vintage tramcar body shell with TRUE window & door cutouts
 * (separate lower skirt, upper header, vertical mullions, rounded corner posts,
 * front windshield bays, and curved domed roof — NO painted solid slabs!).
 */
export function roundedBoxVehicle(o: RoundedBoxVehicleOptions = {}): {
  lowerBody: Poly;
  upperFrame: Poly;
  roofDome: Poly;
  windowGlass: Poly;
  pantograph: Poly;
} {
  const L = o.length ?? 6.4;
  const W = o.width ?? 2.15;
  const H = o.height ?? 2.55;
  const bays = o.sideBays ?? 5;
  const wallT = o.wallThick ?? 0.14;
  const rCorner = o.cornerRadius ?? 0.24;

  const sillY = H * 0.44;
  const winTopY = H * 0.88;
  const halfL = L * 0.5;
  const halfW = W * 0.5;

  const roundXZ = (p: Poly): Poly =>
    deform(p, ([x, y, z]) => {
      const ix = Math.max(0, Math.abs(x) - (halfW - rCorner));
      const iz = Math.max(0, Math.abs(z) - (halfL - rCorner));
      if (ix > 0 && iz > 0) {
        const d = Math.hypot(ix, iz);
        const s = rCorner / Math.max(d, 1e-5);
        const nx = Math.sign(x) * (halfW - rCorner + ix * Math.min(1, s));
        const nz = Math.sign(z) * (halfL - rCorner + iz * Math.min(1, s));
        return [nx, y, nz];
      }
      return [x, y, z];
    });

  // 1. Lower skirt body (rounded corners + subtle waist trim rail)
  const lowerCore = roundXZ(
    box([W, sillY, L], { div: [6, 3, 10], center: [0, sillY * 0.5, 0] }),
  );
  const bumperF = roundXZ(
    box([W * 1.04, 0.22, 0.24], { div: [4, 1, 2], center: [0, 0.18, halfL + 0.04] }),
  );
  const bumperB = roundXZ(
    box([W * 1.04, 0.22, 0.24], { div: [4, 1, 2], center: [0, 0.18, -halfL - 0.04] }),
  );
  const lowerBody = quantizePoly(merge(lowerCore, bumperF, bumperB));

  // 2. Upper frame with REAL window cutouts (corner pillars + side mullions + top header + front/back mullions)
  const frameParts: Poly[] = [];
  const winH = winTopY - sillY;
  const winMidY = (sillY + winTopY) * 0.5;

  // Top header frieze band (rounded corners)
  const headerH = H - winTopY;
  frameParts.push(
    roundXZ(
      box([W, headerH, L], { div: [6, 1, 10], center: [0, winTopY + headerH * 0.5, 0] }),
    ),
  );
  // Belt rail directly below windows
  frameParts.push(
    roundXZ(
      box([W * 1.02, 0.09, L * 1.01], { div: [6, 1, 10], center: [0, sillY + 0.02, 0] }),
    ),
  );

  // Side mullions along both X walls (creating crisp open window bays!)
  for (const sx of [-1, 1]) {
    const xPos = sx * (halfW - wallT * 0.5);
    for (let i = 0; i <= bays; i++) {
      const zPos = -halfL + rCorner * 0.8 + (i / bays) * (L - rCorner * 1.6);
      const mullW = i === 0 || i === bays ? 0.22 : 0.14;
      frameParts.push(
        box([wallT, winH, mullW], { center: [xPos, winMidY, zPos] }),
      );
    }
  }

  // Front & rear windshield mullions (3-pane vintage tram front!)
  for (const sz of [-1, 1]) {
    const zPos = sz * (halfL - wallT * 0.5);
    for (const fx of [-0.62, -0.22, 0.22, 0.62]) {
      frameParts.push(
        box([0.12, winH, wallT], { center: [fx * halfW * 1.35, winMidY, zPos] }),
      );
    }
  }
  const upperFrame = quantizePoly(merge(...frameParts));

  // 3. Arched curved vintage tram roof dome + roof monitor clerestory
  const roofRaw = box([W * 1.03, 0.36, L * 1.02], {
    div: [8, 3, 10],
    center: [0, H + 0.16, 0],
  });
  const roofArch = roundXZ(
    deform(roofRaw, ([x, y, z]) => {
      const nx = Math.min(1, Math.abs(x) / (halfW * 1.03));
      const nz = Math.min(1, Math.abs(z) / (halfL * 1.02));
      const crown = y > H + 0.02 ? (1 - nx * nx * 0.72) * (1 - nz * nz * 0.22) * 0.22 : 0;
      return [x, y + crown, z];
    }),
  );
  const clerestory = roundXZ(
    box([W * 0.56, 0.16, L * 0.74], { div: [4, 1, 6], center: [0, H + 0.44, 0] }),
  );
  const roofDome = quantizePoly(merge(roofArch, clerestory));

  // 4. Recessed glass inner box (set inset by wallT so frames & mullions project in front!)
  const windowGlass = quantizePoly(
    roundXZ(
      box([W - wallT * 1.7, winH - 0.06, L - wallT * 1.7], {
        div: [4, 1, 6],
        center: [0, winMidY, 0],
      }),
    ),
  );

  // 5. Articulated diamond roof pantograph
  const pantoParts: Poly[] = [];
  const baseY = H + 0.52;
  pantoParts.push(box([0.72, 0.08, 0.52], { center: [0, baseY + 0.04, 0] }));
  // Lower and upper diagonal scissor arms on left/right sides
  for (const sx of [-0.34, 0.34]) {
    for (const sz of [-1, 1]) {
      // Lower arm rising outward
      pantoParts.push(
        deform(box([0.04, 0.92, 0.04], { center: [sx, baseY + 0.46, sz * 0.38] }), ([x, y, z]) => {
          const t = (y - baseY) / 0.92;
          return [x, y, z + sz * (t - 0.5) * 0.52];
        }),
      );
      // Upper arm rising inward to contact bow
      pantoParts.push(
        deform(box([0.036, 0.88, 0.036], { center: [sx, baseY + 1.32, sz * 0.36] }), ([x, y, z]) => {
          const t = (y - (baseY + 0.88)) / 0.88;
          return [x, y, z - sz * (t - 0.5) * 0.56];
        }),
      );
    }
  }
  // Upper contact collector bow
  pantoParts.push(box([1.28, 0.05, 0.14], { center: [0, baseY + 1.76, 0] }));
  const pantograph = quantizePoly(merge(...pantoParts));

  return { lowerBody, upperFrame, roofDome, windowGlass, pantograph };
}

export interface ScallopedCanopyOptions {
  /** Outer radius (default 2.8). */
  radius?: number;
  /** Dome rise height (default 1.05). */
  height?: number;
  /** Number of panels / radial ribs (default 8). */
  panels?: number;
  /** Scallop arc dip depth at each panel midpoint (default 0.24). */
  scallop?: number;
  /** Thin cloth thickness (default 0.045). */
  thickness?: number;
}

/**
 * Thin, scalloped, 8-panel ribbed umbrella / market canopy with concave scalloped hems
 * between ribs and crisp radial ridge seams (for 449 Editorial Halftone & 503 awnings).
 */
export function scallopedCanopy(o: ScallopedCanopyOptions = {}): { canopy: Poly; ribs: Poly } {
  const R = o.radius ?? 2.8;
  const H = o.height ?? 1.05;
  const panels = o.panels ?? 8;
  const scallop = o.scallop ?? 0.24;
  const thick = o.thickness ?? 0.045;

  const subPerPanel = 5;
  const nTheta = panels * subPerPanel;
  const nRings = 7;

  const p = poly();
  const buildSheet = (yOff: number, flipWinding: boolean) => {
    const baseIdx = p.verts.length;
    // Apex vertex
    p.verts.push([0, H + yOff, 0]);
    for (let r = 1; r <= nRings; r++) {
      const u = r / nRings; // 0=apex, 1=rim
      for (let t = 0; t < nTheta; t++) {
        const ang = (t / nTheta) * Math.PI * 2;
        const panelFrac = (t % subPerPanel) / subPerPanel; // 0 at rib, 0.5 at mid-panel
        const midBump = Math.sin(panelFrac * Math.PI); // 0 at ribs, 1 at center of gore
        // Slight inward pull & upward scallop arch between ribs near rim
        const radScale = 1 - midBump * 0.075 * Math.pow(u, 1.4);
        const rad = R * u * radScale;
        const domeY = H * Math.cos(u * Math.PI * 0.5) + midBump * scallop * Math.pow(u, 2.2) * 0.55;
        // Rib crease ridge stands subtly proud
        const ribCrease = (1 - midBump) * 0.03 * u;
        p.verts.push([Math.cos(ang) * rad, domeY + ribCrease + yOff, Math.sin(ang) * rad]);
      }
    }
    // Apex fan
    for (let t = 0; t < nTheta; t++) {
      const tn = (t + 1) % nTheta;
      const a = baseIdx;
      const b = baseIdx + 1 + t;
      const c = baseIdx + 1 + tn;
      p.faces.push(flipWinding ? [a, b, c] : [a, c, b]);
    }
    // Rings
    for (let r = 1; r < nRings; r++) {
      const r0 = baseIdx + 1 + (r - 1) * nTheta;
      const r1 = baseIdx + 1 + r * nTheta;
      for (let t = 0; t < nTheta; t++) {
        const tn = (t + 1) % nTheta;
        p.faces.push(
          flipWinding
            ? [r0 + t, r1 + t, r1 + tn, r0 + tn]
            : [r0 + t, r0 + tn, r1 + tn, r1 + t],
        );
      }
    }
    return baseIdx + 1 + (nRings - 1) * nTheta;
  };

  const topRim = buildSheet(0, false);
  const botRim = buildSheet(-thick, true);
  // Stitch outer rim edge
  for (let t = 0; t < nTheta; t++) {
    const tn = (t + 1) % nTheta;
    p.faces.push([topRim + t, topRim + tn, botRim + tn, botRim + t]);
  }

  // Visible radial ribs underside
  const ribParts: Poly[] = [];
  for (let k = 0; k < panels; k++) {
    const ang = (k / panels) * Math.PI * 2;
    const rib = box([R * 0.96, 0.04, 0.04], { div: [6, 1, 1], center: [R * 0.48, 0, 0] });
    const bent = deform(rib, ([x, y, z]) => {
      const u = Math.max(0, Math.min(1, x / R));
      const ry = H * Math.cos(u * Math.PI * 0.5) - thick - 0.02;
      const cx = x * Math.cos(ang) - z * Math.sin(ang);
      const cz = x * Math.sin(ang) + z * Math.cos(ang);
      return [cx, ry + y, cz];
    });
    ribParts.push(bent);
  }

  return { canopy: quantizePoly(weld(p, 1e-5)), ribs: quantizePoly(merge(...ribParts)) };
}

/**
 * Open-rimmed lathe vessel with real interior cavity and rounded lip (e.g., convex rounded
 * teacup with NO stem/pedestal & genuinely open mouth for 536 Hidden-Line Teapot).
 */
export function latheVessel(outerProfile: V2[], wallThick = 0.06, segments = 24): Poly {
  if (outerProfile.length < 2) throw new Error("latheVessel needs >= 2 profile points");
  const full: V2[] = [];
  // Outer wall from bottom center -> outer rim
  if (outerProfile[0][0] > 0.001) full.push([0, outerProfile[0][1]]);
  for (const pt of outerProfile) full.push(pt);
  // Rounded rim lip -> inner cavity wall down to interior floor
  const rim = outerProfile[outerProfile.length - 1];
  full.push([Math.max(0.01, rim[0] - wallThick * 0.5), rim[1] + wallThick * 0.35]);
  for (let i = outerProfile.length - 1; i >= 1; i--) {
    const [r, y] = outerProfile[i];
    full.push([Math.max(0.01, r - wallThick), y]);
  }
  const floorY = outerProfile[0][1] + wallThick * 1.4;
  full.push([Math.max(0.01, outerProfile[1][0] - wallThick), floorY]);
  full.push([0, floorY]);
  return quantizePoly(lathe(full, { segments }));
}

/**
 * Cast 6-spoke mechanical flywheel with flared tapered spokes, concentric stepped bearing
 * rings, hexagonal hub nut & crankpin collar (for 526 Engineering Blueprint).
 */
export function mechanicalWheel(o: { radius?: number; spokes?: number } = {}): {
  wheel: Poly;
  hubNut: Poly;
  crankCollar: Poly;
} {
  const R = o.radius ?? 2.1;
  const nSpokes = o.spokes ?? 6;
  const parts: Poly[] = [];

  // Stepped rim via lathe rotated into XY plane
  const rimProf: V2[] = [
    [R - 0.34, -0.15],
    [R, -0.18],
    [R + 0.04, -0.12],
    [R + 0.04, 0.12],
    [R, 0.18],
    [R - 0.34, 0.15],
    [R - 0.38, 0.09],
    [R - 0.38, -0.09],
    [R - 0.34, -0.15],
  ];
  const rimY = lathe(rimProf, { segments: 32 });
  // Rotate Y-axis lathe into Z-axis flywheel plane (X, Z -> X, Y)
  const toXY = (pl: Poly): Poly => ({
    ...pl,
    verts: pl.verts.map(([x, y, z]) => [x, z, y] as V3),
  });
  parts.push(toXY(rimY));

  // Stepped concentric central hub
  const hubProf: V2[] = [
    [0.14, -0.26],
    [0.54, -0.24],
    [0.54, 0.24],
    [0.36, 0.28],
    [0.36, 0.36],
    [0.14, 0.36],
    [0.14, -0.26],
  ];
  parts.push(toXY(lathe(hubProf, { segments: 24 })));

  // Tapered, organically flared cast spokes
  for (let i = 0; i < nSpokes; i++) {
    const ang = (i / nSpokes) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const spokeRaw = box([R - 0.8, 0.36, 0.16], { div: [6, 2, 2], center: [0.48 + (R - 0.8) * 0.5, 0, 0] });
    const flared = deform(spokeRaw, ([x, y, z]) => {
      const t = Math.max(0, Math.min(1, (x - 0.48) / Math.max(0.2, R - 0.8)));
      // Smooth flared root (hub) + slim neck + slight rim fillet flare
      const flare = 1.0 - 0.48 * Math.sin(t * Math.PI * 0.78) + 0.16 * Math.pow(t, 4);
      const ry = y * flare;
      const rz = z * (1.0 - 0.22 * t);
      return [x * ca - ry * sa, x * sa + ry * ca, rz];
    });
    parts.push(flared);
  }

  // Hexagonal central nut
  const hexNut = toXY(
    lathe(
      [
        [0, -0.18],
        [0.24, -0.18],
        [0.24, 0.18],
        [0.2, 0.22],
        [0, 0.22],
      ],
      { segments: 6 },
    ),
  );

  // Stacked eccentric crankpin bearing collar (centered at origin, positioned by scene)
  const collar = toXY(
    lathe(
      [
        [0, -0.18],
        [0.44, -0.18],
        [0.44, 0.16],
        [0.32, 0.18],
        [0.32, 0.3],
        [0.18, 0.32],
        [0.18, 0.42],
        [0, 0.42],
      ],
      { segments: 20 },
    ),
  );

  return {
    wheel: quantizePoly(merge(...parts)),
    hubNut: quantizePoly(transform(hexNut, translation([0, 0, 0.32]))),
    crankCollar: quantizePoly(collar),
  };
}

/**
 * Pointed Gothic stone arch frame with central mullion & quatrefoil rose tracery
 * (for 136 Cel-Shading Duel hall windows).
 */
export function gothicArchFrame(o: { width?: number; height?: number; depth?: number } = {}): Poly {
  const W = o.width ?? 3.4;
  const H = o.height ?? 6.8;
  const D = o.depth ?? 0.45;
  const parts: Poly[] = [];

  // Left and right stone jamb piers
  parts.push(box([0.52, H, D], { center: [-W * 0.5, H * 0.5, 0] }));
  parts.push(box([0.52, H, D], { center: [W * 0.5, H * 0.5, 0] }));
  // Pointed Gothic arch voussoirs (2 curved stone ribs meeting at peak)
  for (const side of [-1, 1]) {
    const segs = 6;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const tm = (t0 + t1) * 0.5;
      const x = side * W * 0.48 * Math.cos(tm * Math.PI * 0.5);
      const y = H * 0.66 + H * 0.34 * Math.sin(tm * Math.PI * 0.5);
      parts.push(
        box([0.42, 0.58, D * 0.92], { center: [x, y, 0] }),
      );
    }
  }
  // Slender central mullion & upper transom
  parts.push(box([0.11, H * 0.72, D * 0.4], { center: [0, H * 0.36, -0.06] }));
  parts.push(box([W * 0.92, 0.14, D * 0.42], { center: [0, H * 0.66, -0.04] }));
  // Rose tracery ring in upper lancet spandrel
  const roseProf: V2[] = [
    [0.58, -0.08],
    [0.72, -0.08],
    [0.72, 0.08],
    [0.58, 0.08],
    [0.58, -0.08],
  ];
  const rose = lathe(roseProf, { segments: 16 });
  parts.push(
    transform(
      { ...rose, verts: rose.verts.map(([x, y, z]) => [x, z, y] as V3) },
      translation([0, H * 0.79, -0.04]),
    ),
  );

  return quantizePoly(merge(...parts));
}
