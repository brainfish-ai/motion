/**
 * Deterministic build-time procedural mesh baker for the 16 cpp-3d-styles looks.
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 *
 * Usage:
 *   npm run build:cpp-meshes          # regenerate apps/docs/public/showcase/cpp-styles/*.glb
 *   npm run verify:cpp-meshes         # verify checked-in .glb bytes match generator output
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  box,
  curlingSplashRibbon,
  deform,
  drapedCloth,
  ellipsoid,
  facetedArmorTorso,
  facetedKnightHelm,
  facetedRoastTurkey,
  fracturedRidge,
  gothicArchFrame,
  irregularPuddle,
  lathe,
  latheVessel,
  lobedCrown,
  mechanicalWheel,
  merge,
  quadSphere,
  roundedBoxVehicle,
  scallopedCanopy,
  sculptedCatEar,
  sculptedCatHead,
  sculptedFist,
  sculptedHand,
  sculptedHead,
  sculptedPuffinBeak,
  sculptedPuffinBody,
  sculptedStrongmanArm,
  sculptedStrongmanTorso,
  taperedLimb,
  transform,
  translation,
  windsweptPine,
  writeOrCheckGlb,
  type PartSpec,
  type Poly,
  type V2,
  type V3,
} from "@motion-sdk/mesh-gen";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const outDir = path.join(repoRoot, "apps/docs/public/showcase/cpp-styles");

function offsetPoly(p: Poly, delta: V3): Poly {
  return transform(p, translation(delta));
}

function buildBicycle(): { frame: Poly; wheel: Poly } {
  // Slender tubular diamond bicycle frame + fork + saddle + curved handlebars
  const frameParts: Poly[] = [
    // Main diamond tubes (rear axle -> bottom bracket -> seat cluster -> head tube -> bottom bracket)
    taperedLimb([[-0.66, 0.34, 0], [-0.08, 0.34, 0]], [0.024, 0.026], { segments: 7, subdiv: 1 }),
    taperedLimb([[-0.08, 0.34, 0], [-0.22, 0.88, 0]], [0.028, 0.025], { segments: 7, subdiv: 1 }),
    taperedLimb([[-0.66, 0.34, 0], [-0.22, 0.84, 0]], [0.02, 0.022], { segments: 7, subdiv: 1 }),
    taperedLimb([[-0.22, 0.84, 0], [0.46, 0.86, 0]], [0.024, 0.024], { segments: 7, subdiv: 1 }),
    taperedLimb([[-0.08, 0.34, 0], [0.44, 0.78, 0]], [0.026, 0.026], { segments: 7, subdiv: 1 }),
    // Fork down to front axle
    taperedLimb([[0.48, 0.92, 0.04], [0.68, 0.34, 0.04]], [0.022, 0.018], { segments: 6, subdiv: 1 }),
    taperedLimb([[0.48, 0.92, -0.04], [0.68, 0.34, -0.04]], [0.022, 0.018], { segments: 6, subdiv: 1 }),
    // Curved handlebars
    taperedLimb(
      [
        [0.44, 0.98, -0.26],
        [0.5, 1.0, -0.1],
        [0.5, 1.0, 0.1],
        [0.44, 0.98, 0.26],
      ],
      [0.018, 0.02, 0.02, 0.018],
      { segments: 7, subdiv: 2 },
    ),
    // Sculpted narrow saddle
    deform(ellipsoid(0.16, 0.045, 0.08, 4), ([x, y, z]) => [x - 0.24, y + 0.94, z]),
  ];

  // Narrow tyre rim + hub + 10 crisp radial spokes (centered at origin in XY plane)
  const wheelParts: Poly[] = [];
  const rimPts: V3[] = [];
  const rimRads: number[] = [];
  const rimSegs = 20;
  for (let i = 0; i <= rimSegs; i++) {
    const a = (i / rimSegs) * Math.PI * 2;
    rimPts.push([Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0]);
    rimRads.push(0.026);
  }
  wheelParts.push(taperedLimb(rimPts, rimRads, { segments: 8, subdiv: 1, caps: false }));
  wheelParts.push(ellipsoid(0.04, 0.04, 0.055, 3));
  for (let s = 0; s < 10; s++) {
    const a = (s / 10) * Math.PI * 2;
    wheelParts.push(
      taperedLimb(
        [
          [0, 0, 0],
          [Math.cos(a) * 0.32, Math.sin(a) * 0.32, 0],
        ],
        [0.007, 0.007],
        { segments: 4, subdiv: 1, caps: false },
      ),
    );
  }

  return { frame: merge(...frameParts), wheel: merge(...wheelParts) };
}

function build136(): PartSpec[] {
  const torso = facetedArmorTorso({ width: 0.68, height: 0.96, depth: 0.44 });
  const helm = facetedKnightHelm({ radius: 0.27 });
  const plume = taperedLimb(
    [
      [0, 0.22, -0.02],
      [0, 0.38, -0.24],
      [0, 0.28, -0.58],
      [0, 0.04, -0.86],
    ],
    [0.065, 0.09, 0.065, 0.018],
    { segments: 8, subdiv: 3, aspect: [0.65, 1.3] },
  );
  const pauldron = deform(ellipsoid(0.22, 0.16, 0.24, 4), ([x, y, z]) => [
    x * (y < 0 ? 1.15 : 0.92),
    y,
    z,
  ]);
  const arm = taperedLimb(
    [
      [0, 0, 0],
      [0.24, -0.18, 0.08],
      [0.54, -0.12, 0.22],
      [0.68, -0.06, 0.28],
    ],
    [0.115, 0.092, 0.08, 0.095],
    { segments: 9, subdiv: 3 },
  );
  const leg = merge(
    taperedLimb(
      [
        [0, 0.9, 0],
        [0.2, 0.52, 0.06],
        [0.34, 0.14, 0.04],
      ],
      [0.145, 0.115, 0.095],
      { segments: 9, subdiv: 3 },
    ),
    // Pointed armored sabaton boot
    deform(box([0.36, 0.14, 0.16], { div: [3, 2, 2], center: [0.46, 0.07, 0.04] }), ([x, y, z]) => {
      const tip = Math.max(0, (x - 0.38) / 0.26);
      return [x, y * (1 - tip * 0.55), z * (1 - tip * 0.65)];
    }),
  );
  const cape = drapedCloth({
    width: 0.78,
    height: 1.05,
    nx: 10,
    ny: 8,
    pin: "top-edge",
    wind: [-0.25, 0.05, -0.45],
    gravity: -0.35,
    iterations: 40,
    thickness: 0.025,
    seed: 136,
  });
  const sword = merge(
    // Slender diamond-section blade
    deform(box([0.045, 1.55, 0.018], { div: [2, 6, 1], center: [0, 0.86, 0] }), ([x, y, z]) => {
      const t = Math.max(0, (y - 0.08) / 1.55);
      const taper = t > 0.82 ? Math.max(0.06, 1 - ((t - 0.82) / 0.18) * 0.94) : 1 - t * 0.22;
      return [x * taper, y, z * (1 - t * 0.35)];
    }),
    // Swept crossguard
    taperedLimb(
      [
        [-0.24, 0.14, 0],
        [0, 0.08, 0],
        [0.24, 0.14, 0],
      ],
      [0.02, 0.032, 0.02],
      { segments: 6, subdiv: 2 },
    ),
    // Grip & pommel
    taperedLimb([[0, 0.06, 0], [0, -0.22, 0]], [0.028, 0.024], { segments: 7, subdiv: 1 }),
    ellipsoid(0.055, 0.055, 0.045, 3),
  );
  const arch = gothicArchFrame({ width: 3.4, height: 6.8, depth: 0.45 });

  return [
    { name: "knight_torso", poly: torso, crease: 28 },
    { name: "knight_helm", poly: helm, crease: 25 },
    { name: "knight_plume", poly: plume, crease: 65 },
    { name: "knight_pauldron", poly: pauldron, crease: 35 },
    { name: "knight_arm", poly: arm, crease: 32 },
    { name: "knight_leg", poly: leg, crease: 30 },
    { name: "knight_cape", poly: cape, crease: 65 },
    { name: "knight_sword", poly: sword, crease: 20 },
    { name: "gothic_arch", poly: arch, crease: 30 },
  ];
}

function build475(): PartSpec[] {
  // Caricatured pear-shaped gentleman head with prominent nose & jowls
  const gentHead = sculptedHead({
    size: [0.44, 0.56, 0.45],
    jawWidth: 1.18,
    cheekWidth: 1.12,
    nose: [0.09, 0.18, 0.15],
    socketDepth: 0.045,
    brow: 0.045,
    div: 7,
  });
  const gentCoat = deform(
    lathe(
      [
        [0.01, 0],
        [0.54, 0.02],
        [0.56, 0.42],
        [0.44, 0.92],
        [0.52, 1.32],
        [0.24, 1.48],
        [0.01, 1.5],
      ],
      { segments: 14 },
    ),
    ([x, y, z]) => [x * 0.96, y, z * 0.72],
  );
  const gentArm = merge(
    taperedLimb(
      [
        [0, 0, 0],
        [0.2, -0.34, 0.16],
        [0.12, -0.66, 0.42],
      ],
      [0.13, 0.11, 0.09],
      { segments: 10, subdiv: 3 },
    ),
    offsetPoly(sculptedHand({ scale: 0.24, curl: 0.35 }), [0.12, -0.7, 0.48]),
  );
  const gentHat = lathe(
    [
      [0.01, 0],
      [0.88, 0.02],
      [0.92, 0.09],
      [0.62, 0.12],
      [0.58, 0.55],
      [0.66, 1.05],
      [0.62, 1.09],
      [0.01, 1.08],
    ],
    { segments: 20 },
  );
  const guestHeadA = sculptedHead({
    size: [0.34, 0.48, 0.36],
    jawWidth: 0.82,
    nose: [0.07, 0.17, 0.14],
    socketDepth: 0.04,
    div: 6,
  });
  const guestHeadB = sculptedHead({
    size: [0.36, 0.38, 0.36],
    jawWidth: 0.88,
    nose: [0.06, 0.1, 0.08],
    socketDepth: 0.03,
    div: 6,
  });
  const guestTorso = deform(
    lathe(
      [
        [0.01, 0],
        [0.44, 0.04],
        [0.42, 0.56],
        [0.48, 0.96],
        [0.22, 1.12],
        [0.01, 1.14],
      ],
      { segments: 12 },
    ),
    ([x, y, z]) => [x, y, z * 0.7],
  );
  const guestLeg = taperedLimb(
    [
      [0, 0, 0],
      [0, -0.04, 0.44],
      [0, -0.58, 0.54],
      [0, -0.66, 0.74],
    ],
    [0.13, 0.115, 0.095, 0.09],
    { segments: 9, subdiv: 3 },
  );
  const brideGown = merge(
    lathe(
      [
        [0.01, 0],
        [0.86, 0.04],
        [0.54, 0.72],
        [0.3, 1.24],
        [0.38, 1.56],
        [0.18, 1.72],
        [0.01, 1.74],
      ],
      { segments: 16 },
    ),
    offsetPoly(
      drapedCloth({
        width: 0.95,
        height: 1.1,
        nx: 8,
        ny: 6,
        pin: "top-edge",
        wind: [-0.15, 0, -0.35],
        gravity: -0.3,
        iterations: 35,
        thickness: 0.03,
        seed: 475,
      }),
      [0, 0.65, -0.35],
    ),
  );
  // Rose bouquet (flared paper cuff + clustered sculpted petals)
  const bqParts: Poly[] = [
    lathe(
      [
        [0.04, -0.32],
        [0.12, -0.1],
        [0.36, 0.16],
        [0.32, 0.18],
        [0.04, -0.28],
      ],
      { segments: 12 },
    ),
  ];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const r = i === 0 ? 0 : 0.16;
    bqParts.push(
      offsetPoly(ellipsoid(0.11, 0.09, 0.11, 3), [Math.cos(a) * r, 0.22 + (i % 2) * 0.05, Math.sin(a) * r]),
    );
  }

  return [
    { name: "gent_head", poly: gentHead, crease: 65 },
    { name: "gent_coat", poly: gentCoat, crease: 50 },
    { name: "gent_arm", poly: gentArm, crease: 60 },
    { name: "gent_hat", poly: gentHat, crease: 45 },
    { name: "guest_head_a", poly: guestHeadA, crease: 65 },
    { name: "guest_head_b", poly: guestHeadB, crease: 65 },
    { name: "guest_torso", poly: guestTorso, crease: 50 },
    { name: "guest_leg", poly: guestLeg, crease: 55 },
    { name: "bride_gown", poly: brideGown, crease: 60 },
    { name: "bouquet", poly: merge(...bqParts), crease: 55 },
  ];
}

function build370(): PartSpec[] {
  const torso = deform(sculptedStrongmanTorso(), ([x, y, z]) => [x * 1.32, y * 1.06, z * 1.24]);
  const upperArm = deform(sculptedStrongmanArm(), ([x, y, z]) => [x * 1.24, y * 1.62, z * 1.48]);
  const forearm = taperedLimb(
    [
      [0, 0, 0],
      [0, 0.32, 0.02],
      [0, 0.68, 0.04],
      [0, 0.94, 0.02],
    ],
    [0.36, 0.44, 0.34, 0.24],
    { segments: 12, subdiv: 3, aspect: [1.1, 0.98] },
  );
  const fist = sculptedFist(1.62);
  const head = sculptedHead({
    size: [0.54, 0.58, 0.52],
    jawWidth: 1.44,
    cheekWidth: 1.26,
    nose: [0.11, 0.16, 0.14],
    socketDepth: 0.055,
    brow: 0.065,
    noiseAmp: 0.015,
    seed: 370,
    div: 7,
  });
  const stache = merge(
    taperedLimb(
      [
        [0, 0, 0],
        [0.18, -0.02, 0.03],
        [0.36, -0.06, 0.02],
        [0.52, 0.08, -0.02],
      ],
      [0.11, 0.125, 0.085, 0.025],
      { segments: 8, subdiv: 3 },
    ),
    taperedLimb(
      [
        [0, 0, 0],
        [-0.18, -0.02, 0.03],
        [-0.36, -0.06, 0.02],
        [-0.52, 0.08, -0.02],
      ],
      [0.11, 0.125, 0.085, 0.025],
      { segments: 8, subdiv: 3 },
    ),
  );
  const fez = latheVessel(
    [
      [0.34, 0.0],
      [0.32, 0.28],
      [0.27, 0.56],
      [0.24, 0.6],
    ],
    0.04,
    18,
  );
  return [
    { name: "strongman_torso", poly: torso, crease: 70 },
    { name: "strongman_arm", poly: upperArm, crease: 70 },
    { name: "strongman_forearm", poly: forearm, crease: 65 },
    { name: "strongman_fist", poly: fist, crease: 55 },
    { name: "strongman_head", poly: head, crease: 65 },
    { name: "strongman_stache", poly: stache, crease: 60 },
    { name: "fez", poly: fez, crease: 45 },
  ];
}

function build449(): PartSpec[] {
  const umb = scallopedCanopy({ radius: 2.95, height: 1.02, panels: 8, scallop: 0.28, thickness: 0.045 });
  const handle = taperedLimb(
    [
      [0, 1.0, 0],
      [0, -1.6, 0],
      [0, -2.05, 0],
      [0.14, -2.24, 0],
      [0.3, -2.14, 0],
      [0.34, -1.94, 0],
    ],
    [0.04, 0.042, 0.052, 0.058, 0.058, 0.048],
    { segments: 8, subdiv: 3 },
  );
  const adultHead = sculptedHead({
    size: [0.36, 0.52, 0.4],
    jawWidth: 0.84,
    cheekWidth: 1.04,
    nose: [0.075, 0.17, 0.14],
    socketDepth: 0.04,
    brow: 0.04,
    div: 7,
  });
  const adultCoat = deform(
    lathe(
      [
        [0.01, 0],
        [0.82, 0.02],
        [0.76, 0.72],
        [0.72, 1.48],
        [0.78, 2.02],
        [0.52, 2.34],
        [0.24, 2.48],
        [0.01, 2.5],
      ],
      { segments: 16 },
    ),
    ([x, y, z]) => {
      // Hunched forward upper back posture!
      const hunch = Math.max(0, (y - 1.3) / 1.2) * 0.24;
      return [x * 1.1, y, z * 0.76 + hunch];
    },
  );
  const adultArm = merge(
    taperedLimb(
      [
        [0, 0, 0],
        [-0.18, -0.36, 0.18],
        [-0.12, -0.62, 0.54],
      ],
      [0.17, 0.15, 0.12],
      { segments: 10, subdiv: 3 },
    ),
    offsetPoly(sculptedHand({ scale: 0.24, curl: 0.45 }), [-0.12, -0.6, 0.6]),
  );
  const childHead = sculptedHead({
    size: [0.34, 0.37, 0.35],
    jawWidth: 0.86,
    nose: [0.055, 0.09, 0.08],
    socketDepth: 0.03,
    div: 6,
  });
  const childCoat = deform(
    lathe(
      [
        [0.01, 0],
        [0.64, 0.02],
        [0.52, 0.52],
        [0.36, 1.05],
        [0.2, 1.24],
        [0.01, 1.26],
      ],
      { segments: 14 },
    ),
    ([x, y, z]) => [x, y, z * 0.82],
  );
  const childBeret = deform(
    lathe(
      [
        [0.01, 0],
        [0.3, 0.02],
        [0.46, 0.12],
        [0.42, 0.24],
        [0.06, 0.3],
        [0.01, 0.35],
      ],
      { segments: 14 },
    ),
    ([x, y, z]) => [x * 1.12 + y * 0.28, y, z * 1.04],
  );
  const scarf = drapedCloth({
    width: 1.65,
    height: 0.34,
    nx: 14,
    ny: 4,
    pin: "left-edge",
    wind: [0.55, 0.1, 0.22],
    gravity: -0.14,
    iterations: 50,
    thickness: 0.028,
    seed: 449,
  });

  return [
    { name: "umbrella_canopy", poly: umb.canopy, crease: 42 },
    { name: "umbrella_ribs", poly: umb.ribs, crease: 35 },
    { name: "umbrella_handle", poly: handle, crease: 55 },
    { name: "adult_head", poly: adultHead, crease: 65 },
    { name: "adult_coat", poly: adultCoat, crease: 50 },
    { name: "adult_arm", poly: adultArm, crease: 60 },
    { name: "child_head", poly: childHead, crease: 65 },
    { name: "child_coat", poly: childCoat, crease: 50 },
    { name: "child_beret", poly: childBeret, crease: 60 },
    { name: "scarf", poly: scarf, crease: 65 },
  ];
}

function build496(): PartSpec[] {
  const workerHead = sculptedHead({
    size: [0.46, 0.56, 0.48],
    jawWidth: 1.06,
    nose: [0.09, 0.16, 0.16],
    socketDepth: 0.05,
    brow: 0.05,
    div: 7,
  });
  const workerTorso = deform(
    lathe(
      [
        [0.01, 0],
        [0.54, 0.04],
        [0.6, 0.52],
        [0.52, 1.08],
        [0.58, 1.48],
        [0.24, 1.66],
        [0.01, 1.68],
      ],
      { segments: 12 },
    ),
    ([x, y, z]) => [x * 1.04, y, z * 0.78],
  );
  const workerLimb = taperedLimb(
    [
      [0, 0, 0],
      [0.22, -0.38, 0.16],
      [0.08, -0.84, 0.34],
    ],
    [0.18, 0.15, 0.13],
    { segments: 10, subdiv: 3 },
  );
  const workerBoot = merge(
    deform(box([0.52, 0.28, 0.88], { div: [3, 2, 4], center: [0, 0.14, 0.16] }), ([x, y, z]) => {
      const toe = Math.max(0, (z - 0.15) / 0.45);
      return [x * (1 - toe * 0.25), y * (1 - toe * 0.22) + (z > 0.35 && y < 0.08 ? 0.04 : 0), z];
    }),
    taperedLimb([[0, 0.24, -0.1], [0, 0.68, -0.12]], [0.18, 0.16], { segments: 10, subdiv: 2 }),
  );
  const inspectorHead = sculptedHead({
    size: [0.54, 0.64, 0.52],
    jawWidth: 0.92,
    nose: [0.09, 0.18, 0.16],
    socketDepth: 0.05,
    brow: 0.06,
    div: 7,
  });
  const inspectorHair = merge(
    taperedLimb(
      [
        [-0.48, 0.12, 0.05],
        [-0.12, 0.52, 0.16],
        [0.36, 0.58, 0.06],
        [0.72, 0.38, -0.08],
      ],
      [0.16, 0.28, 0.24, 0.06],
      { segments: 9, subdiv: 3, aspect: [1.1, 1.35] },
    ),
    taperedLimb(
      [
        [-0.36, 0.28, -0.14],
        [0.1, 0.66, -0.06],
        [0.58, 0.62, -0.18],
      ],
      [0.15, 0.24, 0.07],
      { segments: 8, subdiv: 3 },
    ),
  );
  const inspectorJacket = deform(
    lathe(
      [
        [0.01, 0],
        [0.92, 0.04],
        [0.84, 0.85],
        [0.76, 1.68],
        [0.88, 2.26],
        [0.36, 2.48],
        [0.01, 2.5],
      ],
      { segments: 12 },
    ),
    ([x, y, z]) => [x * 0.95, y, z * 0.68],
  );
  const pressArm = merge(
    taperedLimb(
      [
        [0, 0, 0],
        [0.9, 0.38, 0],
        [1.95, 0.34, 0],
        [2.6, -0.2, 0],
      ],
      [0.11, 0.095, 0.085, 0.09],
      { segments: 9, subdiv: 3 },
    ),
    offsetPoly(
      lathe(
        [
          [0.01, -0.55],
          [0.34, -0.52],
          [0.24, -0.22],
          [0.28, 0.04],
          [0.01, 0.06],
        ],
        { segments: 14 },
      ),
      [2.6, -0.2, 0],
    ),
  );
  const splash = curlingSplashRibbon(496);
  const puddle = irregularPuddle(2.6, 496);

  return [
    { name: "worker_head", poly: workerHead, crease: 65 },
    { name: "worker_torso", poly: workerTorso, crease: 45 },
    { name: "worker_limb", poly: workerLimb, crease: 55 },
    { name: "worker_boot", poly: workerBoot, crease: 40 },
    { name: "inspector_head", poly: inspectorHead, crease: 65 },
    { name: "inspector_hair", poly: inspectorHair, crease: 55 },
    { name: "inspector_jacket", poly: inspectorJacket, crease: 42 },
    { name: "press_arm", poly: pressArm, crease: 38 },
    { name: "paint_splash", poly: splash, crease: 65 },
    { name: "paint_puddle", poly: puddle, crease: 55 },
  ];
}

function build503(): PartSpec[] {
  const tram = roundedBoxVehicle({
    length: 5.4,
    width: 1.92,
    height: 2.38,
    sideBays: 5,
    cornerRadius: 0.28,
    wallThick: 0.14,
  });
  // Sloped scalloped storefront awning
  const awning = deform(box([3.2, 0.16, 1.35], { div: [10, 1, 4] }), ([x, y, z]) => {
    const slopeY = -z * 0.42;
    const scallop = z > 0.5 ? Math.sin(((x + 1.6) / 3.2) * Math.PI * 8) * 0.09 : 0;
    return [x, y + slopeY - Math.abs(scallop), z];
  });
  const bike = buildBicycle();
  return [
    { name: "tram_lower", poly: tram.lowerBody, crease: 35 },
    { name: "tram_upper", poly: tram.upperFrame, crease: 35 },
    { name: "tram_roof", poly: tram.roofDome, crease: 60 },
    { name: "tram_glass", poly: tram.windowGlass, crease: 40 },
    { name: "tram_pantograph", poly: tram.pantograph, crease: 25 },
    { name: "shop_awning", poly: awning, crease: 40 },
    { name: "bike_frame", poly: bike.frame, crease: 35 },
    { name: "bike_wheel", poly: bike.wheel, crease: 35 },
  ];
}

function build473(): PartSpec[] {
  const cliffA = fracturedRidge({
    radius: 2.2,
    height: 9.2,
    verticalStretch: 3.4,
    amplitude: 0.42,
    topTaper: 0.34,
    seed: 473,
    radialSegs: 18,
    heightSegs: 16,
  });
  const cliffB = fracturedRidge({
    radius: 2.6,
    height: 7.4,
    verticalStretch: 2.8,
    amplitude: 0.38,
    topTaper: 0.44,
    seed: 479,
    radialSegs: 18,
    heightSegs: 14,
  });
  const peakFar = fracturedRidge({
    radius: 3.8,
    height: 10.5,
    verticalStretch: 2.6,
    amplitude: 0.32,
    topTaper: 0.24,
    seed: 487,
    radialSegs: 16,
    heightSegs: 12,
  });
  const pine = windsweptPine(473);
  const scroll = drapedCloth({
    width: 2.9,
    height: 1.75,
    nx: 16,
    ny: 10,
    pin: "top-corners",
    wind: [0.16, 0.08, 0.48],
    gravity: -0.34,
    iterations: 60,
    thickness: 0.032,
    seed: 473,
  });
  const hanfu = merge(
    lathe(
      [
        [0.01, 0],
        [0.44, 0.02],
        [0.36, 0.56],
        [0.24, 1.02],
        [0.32, 1.32],
        [0.14, 1.48],
        [0.01, 1.5],
      ],
      { segments: 12 },
    ),
    // Sweeping wide hanfu sleeves
    taperedLimb(
      [
        [-0.24, 1.24, 0.04],
        [-0.56, 1.02, 0.2],
        [-0.78, 1.18, 0.38],
      ],
      [0.13, 0.16, 0.08],
      { segments: 9, subdiv: 3, aspect: [0.8, 1.35] },
    ),
    taperedLimb(
      [
        [0.24, 1.24, 0.04],
        [0.54, 1.02, 0.2],
        [0.74, 1.18, 0.38],
      ],
      [0.13, 0.16, 0.08],
      { segments: 9, subdiv: 3, aspect: [0.8, 1.35] },
    ),
  );
  // Upturned curved-eave pavilion roof
  const pavRoof = deform(
    lathe(
      [
        [0.01, 1.05],
        [0.38, 0.85],
        [0.95, 0.42],
        [1.75, 0.08],
        [2.05, 0.16],
        [1.82, 0.0],
        [0.01, 0.0],
      ],
      { segments: 8 },
    ),
    ([x, y, z]) => {
      const cornerBoost = Math.pow(Math.abs(x * z) / (Math.hypot(x, z) + 0.01), 1.3) * 0.18;
      return [x, y + (y < 0.35 ? cornerBoost : 0), z];
    },
  );

  return [
    { name: "karst_cliff_a", poly: cliffA, crease: 40 },
    { name: "karst_cliff_b", poly: cliffB, crease: 40 },
    { name: "karst_peak_far", poly: peakFar, crease: 50 },
    { name: "pine_trunk", poly: pine.trunk, crease: 50 },
    { name: "pine_foliage", poly: pine.foliage, crease: 45 },
    { name: "scroll_draped", poly: scroll, crease: 70 },
    { name: "hanfu_body", poly: hanfu, crease: 55 },
    { name: "pavilion_roof", poly: pavRoof, crease: 35 },
  ];
}

function build271(): PartSpec[] {
  const bike = buildBicycle();
  // Forward-leaning sculpted cyclist torso + hips
  const cyclistBody = taperedLimb(
    [
      [-0.24, 0.96, 0],
      [-0.08, 1.18, 0],
      [0.14, 1.36, 0],
      [0.3, 1.44, 0],
    ],
    [0.15, 0.16, 0.18, 0.13],
    { segments: 10, subdiv: 3, aspect: [1.0, 1.15] },
  );
  // Compact sculpted head + streamlined cycling helmet
  const cyclistHead = merge(
    offsetPoly(sculptedHead({ size: [0.13, 0.15, 0.14], jawWidth: 0.85, div: 5 }), [0.38, 1.56, 0]),
    deform(ellipsoid(0.17, 0.11, 0.14, 4), ([x, y, z]) => [
      x * (x < 0 ? 1.25 : 1.0) + 0.36,
      y + 1.64,
      z,
    ]),
  );
  // Bent pedalling legs + forward-reaching arms
  const cyclistLimbs = merge(
    // Near leg (knee bent up on pedal stroke)
    taperedLimb(
      [
        [-0.22, 0.94, 0.1],
        [0.08, 0.72, 0.12],
        [-0.06, 0.34, 0.1],
      ],
      [0.095, 0.075, 0.055],
      { segments: 8, subdiv: 3 },
    ),
    // Far leg (extended down)
    taperedLimb(
      [
        [-0.22, 0.94, -0.1],
        [-0.04, 0.62, -0.11],
        [-0.14, 0.28, -0.1],
      ],
      [0.095, 0.075, 0.055],
      { segments: 8, subdiv: 3 },
    ),
    // Left & right arms reaching to handlebars
    taperedLimb(
      [
        [0.24, 1.4, 0.15],
        [0.36, 1.18, 0.22],
        [0.48, 1.0, 0.22],
      ],
      [0.068, 0.055, 0.045],
      { segments: 8, subdiv: 3 },
    ),
    taperedLimb(
      [
        [0.24, 1.4, -0.15],
        [0.36, 1.18, -0.22],
        [0.48, 1.0, -0.22],
      ],
      [0.068, 0.055, 0.045],
      { segments: 8, subdiv: 3 },
    ),
  );
  // Compact fallen pedestrian entangled near crate
  const fallen = merge(
    taperedLimb(
      [
        [-0.36, 0.14, 0.05],
        [-0.04, 0.2, 0.0],
        [0.28, 0.22, -0.06],
      ],
      [0.14, 0.16, 0.14],
      { segments: 9, subdiv: 3 },
    ),
    taperedLimb(
      [
        [-0.36, 0.14, 0.12],
        [-0.64, 0.22, 0.24],
        [-0.86, 0.08, 0.12],
      ],
      [0.085, 0.07, 0.055],
      { segments: 7, subdiv: 2 },
    ),
    taperedLimb(
      [
        [-0.36, 0.14, -0.08],
        [-0.68, 0.1, -0.24],
        [-0.9, 0.08, -0.14],
      ],
      [0.085, 0.07, 0.055],
      { segments: 7, subdiv: 2 },
    ),
    taperedLimb(
      [
        [0.24, 0.24, 0.1],
        [0.44, 0.36, 0.28],
      ],
      [0.065, 0.048],
      { segments: 7, subdiv: 2 },
    ),
    offsetPoly(sculptedHead({ size: [0.13, 0.14, 0.13], div: 4 }), [0.44, 0.26, -0.08]),
  );
  // Open slatted market produce crate
  const crateParts: Poly[] = [
    box([0.78, 0.04, 0.56], { center: [0, 0.02, 0] }),
    box([0.78, 0.36, 0.04], { center: [0, 0.2, 0.26] }),
    box([0.78, 0.36, 0.04], { center: [0, 0.2, -0.26] }),
    box([0.04, 0.36, 0.52], { center: [0.37, 0.2, 0] }),
    box([0.04, 0.36, 0.52], { center: [-0.37, 0.2, 0] }),
  ];

  return [
    { name: "cyclist_body", poly: cyclistBody, crease: 55 },
    { name: "cyclist_head", poly: cyclistHead, crease: 55 },
    { name: "cyclist_limbs", poly: cyclistLimbs, crease: 55 },
    { name: "bike_frame", poly: bike.frame, crease: 35 },
    { name: "bike_wheel", poly: bike.wheel, crease: 35 },
    { name: "fallen_pedestrian", poly: fallen, crease: 55 },
    { name: "produce_crate", poly: merge(...crateParts), crease: 25 },
  ];
}

function build227(): PartSpec[] {
  const turkey = facetedRoastTurkey();
  const drumstick = merge(
    taperedLimb(
      [
        [0, 0, 0],
        [-0.42, 0.22, 0.06],
        [-0.74, 0.42, 0.08],
      ],
      [0.3, 0.19, 0.085],
      { segments: 7, subdiv: 2 },
    ),
  );
  const drumBone = merge(
    taperedLimb([[-0.7, 0.4, 0.08], [-1.02, 0.58, 0.1]], [0.055, 0.045], { segments: 6, subdiv: 1 }),
    offsetPoly(ellipsoid(0.08, 0.07, 0.08, 2), [-1.06, 0.61, 0.13]),
    offsetPoly(ellipsoid(0.07, 0.065, 0.07, 2), [-1.04, 0.55, 0.06]),
  );
  // Slender curved 4-tine silver serving fork
  const forkParts: Poly[] = [
    taperedLimb(
      [
        [1.95, 0.0, 0],
        [0.45, -0.04, 0],
        [-0.75, -0.06, 0],
        [-1.18, 0.02, 0],
      ],
      [0.055, 0.042, 0.036, 0.055],
      { segments: 6, subdiv: 3, aspect: [0.55, 1.4] },
    ),
    box([0.12, 0.06, 0.48], { center: [-1.18, 0.02, 0] }),
  ];
  for (let ti = 0; ti < 4; ti++) {
    const tz = (ti - 1.5) * 0.135;
    forkParts.push(
      taperedLimb(
        [
          [-1.2, 0.02, tz],
          [-2.05, 0.08, tz * 1.04],
          [-2.95, 0.22, tz * 0.96],
        ],
        [0.026, 0.022, 0.008],
        { segments: 5, subdiv: 3 },
      ),
    );
  }
  const servingHand = sculptedHand({ scale: 0.92, curl: 0.45 });
  const guestBody = merge(
    deform(
      lathe(
        [
          [0.01, 0],
          [0.52, 0.04],
          [0.48, 0.68],
          [0.58, 1.24],
          [0.24, 1.4],
          [0.01, 1.42],
        ],
        { segments: 8 },
      ),
      ([x, y, z]) => [x, y, z * 0.72],
    ),
    // Bent articulated arms raised in shock!
    taperedLimb(
      [
        [-0.5, 1.15, 0.05],
        [-0.76, 1.02, 0.24],
        [-0.64, 1.52, 0.36],
      ],
      [0.13, 0.11, 0.09],
      { segments: 6, subdiv: 2 },
    ),
    taperedLimb(
      [
        [0.5, 1.15, 0.05],
        [0.76, 1.02, 0.24],
        [0.64, 1.52, 0.36],
      ],
      [0.13, 0.11, 0.09],
      { segments: 6, subdiv: 2 },
    ),
  );
  const guestHead = sculptedHead({
    size: [0.36, 0.42, 0.36],
    jawWidth: 0.92,
    nose: [0.08, 0.14, 0.14],
    socketDepth: 0.04,
    div: 4,
  });
  const chefToque = lathe(
    [
      [0.01, 0],
      [0.34, 0.02],
      [0.34, 0.36],
      [0.52, 0.56],
      [0.54, 0.82],
      [0.38, 0.98],
      [0.01, 1.02],
    ],
    { segments: 8 },
  );

  return [
    { name: "turkey_carcass", poly: turkey, crease: 0 },
    { name: "turkey_drumstick", poly: drumstick, crease: 0 },
    { name: "turkey_bone", poly: drumBone, crease: 0 },
    { name: "silver_fork", poly: merge(...forkParts), crease: 20 },
    { name: "serving_hand", poly: servingHand, crease: 0 },
    { name: "guest_body", poly: guestBody, crease: 0 },
    { name: "guest_head", poly: guestHead, crease: 0 },
    { name: "chef_toque", poly: chefToque, crease: 0 },
  ];
}

function build470(): PartSpec[] {
  // Sculpted 3/4-profile face oriented facing right (+X) with pointed nose, cheekbone, lips & orbital socket!
  const rawHead = sculptedHead({
    size: [1.38, 1.82, 1.44],
    jawWidth: 0.72,
    cheekWidth: 1.08,
    nose: [0.22, 0.48, 0.52],
    socketDepth: 0.16,
    brow: 0.14,
    div: 8,
  });
  // Rotate head +90° around Y so nose points +X (screen right) in profile!
  const risoHead: Poly = {
    ...rawHead,
    verts: rawHead.verts.map(([x, y, z]) => [z, y, -x] as V3),
  };

  // Swept layered curly hair volumes fanning generously toward screen-left (-X)!
  const curlSpecs: Array<[V3[], number[]]> = [
    [
      [
        [0.45, 1.65, 0.05],
        [-0.55, 2.02, 0.08],
        [-1.85, 1.76, -0.04],
        [-2.78, 1.05, -0.14],
      ],
      [0.48, 0.68, 0.62, 0.36],
    ],
    [
      [
        [-0.45, 1.45, 0.25],
        [-1.65, 1.25, 0.16],
        [-2.85, 0.42, -0.02],
        [-3.25, -0.68, -0.12],
      ],
      [0.54, 0.68, 0.64, 0.38],
    ],
    [
      [
        [-0.95, 0.45, 0.15],
        [-2.05, -0.05, 0.08],
        [-2.95, -0.95, -0.06],
        [-2.85, -1.95, -0.18],
      ],
      [0.58, 0.68, 0.62, 0.34],
    ],
    [
      [
        [-0.65, -0.55, -0.1],
        [-1.55, -1.25, -0.12],
        [-2.25, -2.18, -0.2],
        [-1.95, -2.85, -0.28],
      ],
      [0.56, 0.64, 0.56, 0.32],
    ],
    [
      [
        [0.15, 1.78, 0.32],
        [0.82, 1.68, 0.24],
        [1.26, 1.32, 0.12],
      ],
      [0.36, 0.38, 0.22],
    ],
  ];
  const hairCurls = merge(
    ...curlSpecs.map(([pts, rads]) =>
      taperedLimb(pts, rads, { segments: 10, subdiv: 4, aspect: [1.15, 0.85] }),
    ),
  );

  // Articulated rounded sculpted hand (fingers curved toward headphone!)
  const hand = sculptedHand({ scale: 1.55, curl: 0.28, thumbOut: true });

  // Stepped cylindrical vintage headphone earcup with 3 concentric recessed rings (axis along Z)
  const cupProf: V2[] = [
    [0.01, -0.45],
    [0.98, -0.44],
    [1.1, -0.32],
    [1.12, 0.08],
    [1.02, 0.18],
    [0.88, 0.18],
    [0.86, 0.34],
    [0.72, 0.38],
    [0.68, 0.28],
    [0.56, 0.3],
    [0.54, 0.42],
    [0.01, 0.44],
  ];
  const cupY = lathe(cupProf, { segments: 24 });
  const headphone: Poly = {
    ...cupY,
    verts: cupY.verts.map(([x, y, z]) => [x, z, y] as V3),
  };

  return [
    { name: "riso_head", poly: risoHead, crease: 65 },
    { name: "riso_hair", poly: hairCurls, crease: 65 },
    { name: "riso_hand", poly: hand, crease: 65 },
    { name: "riso_headphone", poly: headphone, crease: 42 },
  ];
}

function build526(): PartSpec[] {
  const mw = mechanicalWheel({ radius: 2.1, spokes: 6 });
  // Forged connecting rod with tapered I-beam shaft & rounded eye bearings
  const conrod = merge(
    deform(box([4.18, 0.34, 0.16], { div: [8, 2, 2] }), ([x, y, z]) => {
      const t = (x + 2.09) / 4.18; // 0=crank end, 1=crosshead end
      const taper = 1.0 - 0.24 * t;
      return [x, y * taper, z];
    }),
    offsetPoly(
      { ...lathe([[0.22, -0.16], [0.42, -0.16], [0.42, 0.16], [0.22, 0.16], [0.22, -0.16]], { segments: 18 }),
        verts: lathe([[0.22, -0.16], [0.42, -0.16], [0.42, 0.16], [0.22, 0.16], [0.22, -0.16]], { segments: 18 }).verts.map(([x, y, z]) => [x, z, y] as V3) },
      [-2.09, 0, 0],
    ),
    offsetPoly(
      { ...lathe([[0.18, -0.16], [0.34, -0.16], [0.34, 0.16], [0.18, 0.16], [0.18, -0.16]], { segments: 18 }),
        verts: lathe([[0.18, -0.16], [0.34, -0.16], [0.34, 0.16], [0.18, 0.16], [0.18, -0.16]], { segments: 18 }).verts.map(([x, y, z]) => [x, z, y] as V3) },
      [2.09, 0, 0],
    ),
  );
  // Articulated crosshead with rounded cylindrical rail collars
  const collar = lathe(
    [
      [0.14, -0.45],
      [0.28, -0.45],
      [0.28, 0.45],
      [0.14, 0.45],
      [0.14, -0.45],
    ],
    { segments: 16 },
  );
  const collarX: Poly = { ...collar, verts: collar.verts.map(([x, y, z]) => [y, x, z] as V3) };
  const crosshead = merge(
    offsetPoly(collarX, [0, 0.92, -0.12]),
    offsetPoly(collarX, [0, -0.92, -0.12]),
    box([0.56, 1.84, 0.3], { center: [0, 0, -0.06] }),
  );
  return [
    { name: "flywheel_cast", poly: mw.wheel, crease: 35 },
    { name: "hub_hex_nut", poly: mw.hubNut, crease: 25 },
    { name: "crank_collar", poly: mw.crankCollar, crease: 35 },
    { name: "conrod_cast", poly: conrod, crease: 32 },
    { name: "crosshead_cast", poly: crosshead, crease: 32 },
  ];
}

function build535(): PartSpec[] {
  // Tapered rounded-bow canal boat hull with sheer line
  const hull = deform(box([3.3, 0.56, 1.38], { div: [10, 3, 6], center: [0, 0.24, 0] }), ([x, y, z]) => {
    const bowT = Math.max(0, (x - 0.65) / 1.0);
    const sternT = Math.max(0, (-x - 1.0) / 0.65);
    const pinch = Math.max(0.18, 1 - bowT * bowT * 0.84 - sternT * sternT * 0.32);
    const keel = y < 0.14 ? 0.78 : 1.0;
    const sheer = bowT * 0.14 + sternT * 0.06;
    return [x, y + sheer, z * pinch * keel];
  });
  const cabin = merge(
    deform(box([1.85, 0.72, 1.02], { div: [4, 2, 3], center: [-0.24, 0.88, 0] }), ([x, y, z]) => [
      x,
      y,
      z * (y > 1.0 ? 0.92 : 1.0),
    ]),
    // Prominent smokestack
    offsetPoly(
      lathe(
        [
          [0.01, 0],
          [0.16, 0],
          [0.14, 0.68],
          [0.19, 0.74],
          [0.18, 0.82],
          [0.01, 0.82],
        ],
        { segments: 10 },
      ),
      [0.36, 1.24, 0],
    ),
  );
  const treeCrown = lobedCrown({ radius: 0.96, lobes: 7, seed: 535 });
  return [
    { name: "boat_hull", poly: hull, crease: 35 },
    { name: "boat_cabin", poly: cabin, crease: 30 },
    { name: "tree_crown", poly: treeCrown, crease: 28 },
  ];
}

function build534(): PartSpec[] {
  const puffinBody = deform(sculptedPuffinBody(), ([x, y, z]) => [x * 1.32, y * 0.94, z * 1.24]);
  const puffinBeak = sculptedPuffinBeak();
  const puffinWing = deform(ellipsoid(0.14, 0.38, 0.24, 5), ([x, y, z]) => [
    x - y * 0.22,
    y,
    z * (1 - Math.max(0, -y) * 0.5),
  ]);
  const lighthouse = lathe(
    [
      [0.01, 0],
      [0.82, 0.0],
      [0.64, 1.8],
      [0.52, 3.65],
      [0.74, 3.74],
      [0.74, 3.92],
      [0.44, 3.94],
      [0.44, 4.46],
      [0.64, 4.5],
      [0.01, 5.22],
    ],
    { segments: 16 },
  );
  const basalt = fracturedRidge({
    radius: 1.9,
    height: 1.15,
    verticalStretch: 1.4,
    amplitude: 0.34,
    terraces: 4,
    topTaper: 0.72,
    seed: 534,
    radialSegs: 16,
    heightSegs: 8,
  });
  return [
    { name: "puffin_body", poly: puffinBody, crease: 65 },
    { name: "puffin_beak", poly: puffinBeak, crease: 30 },
    { name: "puffin_wing", poly: puffinWing, crease: 55 },
    { name: "lighthouse_tower", poly: lighthouse, crease: 35 },
    { name: "basalt_crag", poly: basalt, crease: 35 },
  ];
}

function build536(): PartSpec[] {
  // High-smoothness lathe & swept silhouettes — wireframe density is controlled independently by hiddenLine divisions!
  const teacup = latheVessel(
    [
      [0.34, 0.0],
      [0.42, 0.08],
      [0.58, 0.22],
      [0.74, 0.44],
      [0.86, 0.72],
      [0.94, 0.98],
      [0.99, 1.2],
    ],
    0.055,
    30,
  );
  // Continuously curved bulbous teapot belly with smooth rounded silhouette
  const teapotBelly = latheVessel(
    [
      [0.72, 0.0],
      [0.84, 0.08],
      [1.18, 0.24],
      [1.46, 0.52],
      [1.62, 0.86],
      [1.6, 1.18],
      [1.42, 1.5],
      [1.16, 1.76],
      [0.94, 1.9],
      [0.82, 1.96],
    ],
    0.065,
    32,
  );
  // Smoothly swept S-curve tapered spout with flared downturned lip
  const teapotSpout = taperedLimb(
    [
      [1.2, 0.66, 0],
      [1.66, 0.78, 0],
      [1.98, 1.18, 0],
      [2.24, 1.66, 0],
      [2.44, 1.92, 0],
      [2.56, 1.9, 0],
    ],
    [0.3, 0.24, 0.19, 0.15, 0.135, 0.16],
    { segments: 16, subdiv: 4, caps: false },
  );
  // Smooth continuous tubular scroll handle
  const teapotHandle = taperedLimb(
    [
      [-1.14, 1.64, 0],
      [-1.76, 1.86, 0],
      [-2.24, 1.58, 0],
      [-2.32, 1.06, 0],
      [-2.0, 0.64, 0],
      [-1.34, 0.5, 0],
    ],
    [0.145, 0.155, 0.155, 0.15, 0.14, 0.135],
    { segments: 16, subdiv: 4 },
  );
  const teapotLid = lathe(
    [
      [0.01, 1.88],
      [0.84, 1.88],
      [0.88, 1.98],
      [0.72, 2.12],
      [0.44, 2.22],
      [0.14, 2.26],
      [0.22, 2.38],
      [0.16, 2.5],
      [0.01, 2.54],
    ],
    { segments: 28 },
  );
  return [
    { name: "teacup", poly: teacup, crease: 65 },
    { name: "teapot_belly", poly: teapotBelly, crease: 65 },
    { name: "teapot_spout", poly: teapotSpout, crease: 65 },
    { name: "teapot_handle", poly: teapotHandle, crease: 65 },
    { name: "teapot_lid", poly: teapotLid, crease: 55 },
  ];
}

function build553(): PartSpec[] {
  // Smooth high-subdivision spherical basketball
  const ball = quadSphere(1.0, 7);
  // Continuous flowing rubber seam loops wrapping cleanly around the sphere
  const seamLoop = (fn: (t: number) => V3) => {
    const pts: V3[] = [];
    const rads: number[] = [];
    const N = 32;
    for (let i = 0; i <= N; i++) {
      pts.push(fn((i / N) * Math.PI * 2));
      rads.push(0.024);
    }
    return taperedLimb(pts, rads, { segments: 6, subdiv: 1, caps: false });
  };
  const seams = merge(
    // Equator
    seamLoop((a) => [Math.cos(a) * 1.005, Math.sin(a) * 0.18, Math.sin(a) * 0.985]),
    // Meridian
    seamLoop((a) => [Math.cos(a) * 0.12, Math.cos(a) * 0.995, Math.sin(a) * 1.005]),
    // Curved side basketball ribs
    seamLoop((a) => {
      const r = 0.74;
      const z = Math.sin(a) * r;
      const y = Math.cos(a) * r;
      const x = Math.sqrt(Math.max(0.01, 1.01 - y * y - z * z));
      return [x, y, z];
    }),
    seamLoop((a) => {
      const r = 0.74;
      const z = Math.sin(a) * r;
      const y = Math.cos(a) * r;
      const x = -Math.sqrt(Math.max(0.01, 1.01 - y * y - z * z));
      return [x, y, z];
    }),
  );
  // Slender cantilevered tapered louver slicer blade (~40% thinner!) + sleek T-foot base
  const blade = deform(box([1.42, 0.044, 0.54], { div: [4, 1, 2] }), ([x, y, z]) => {
    const taper = x < 0 ? 1 - Math.abs(x) * 0.22 : 1;
    return [x, y * (z > 0 ? 1.05 : 0.78), z * taper];
  });
  const tBase = merge(
    box([1.82, 0.1, 0.42], { center: [0, 0.05, 0] }),
    box([0.28, 0.11, 1.36], { center: [0.55, 0.055, 0] }),
    box([0.22, 0.12, 0.58], { center: [-0.82, 0.06, 0] }),
  );
  return [
    { name: "basketball", poly: ball, crease: 180 },
    { name: "basketball_seams", poly: seams, crease: 65 },
    { name: "gate_blade", poly: blade, crease: 25 },
    { name: "gate_t_base", poly: tBase, crease: 25 },
  ];
}

function build533(): PartSpec[] {
  const catHead = deform(sculptedCatHead(), ([x, y, z]) => [x * 1.05, y * 0.96, z * 1.04]);
  const earL = sculptedCatEar(-1);
  const earR = sculptedCatEar(1);
  // Broad sculpted almond feline orbital eye rim
  const eyePts: V3[] = [];
  const eyeRads: number[] = [];
  const N = 18;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    eyePts.push([Math.cos(a) * 0.34, Math.sin(a) * 0.25, Math.cos(a) * -0.04]);
    eyeRads.push(0.036);
  }
  const eyeRim = taperedLimb(eyePts, eyeRads, { segments: 6, subdiv: 1, caps: false });
  return [
    { name: "cat_head", poly: catHead, crease: 70 },
    { name: "cat_ear_l", poly: earL, crease: 55 },
    { name: "cat_ear_r", poly: earR, crease: 55 },
    { name: "cat_eye_rim", poly: eyeRim, crease: 55 },
  ];
}

const RECIPES: Array<[string, () => PartSpec[]]> = [
  ["534", build534],
  ["271", build271],
  ["503", build503],
  ["473", build473],
  ["136", build136],
  ["475", build475],
  ["370", build370],
  ["449", build449],
  ["535", build535],
  ["533", build533],
  ["553", build553],
  ["227", build227],
  ["496", build496],
  ["536", build536],
  ["526", build526],
  ["470", build470],
];

const checkOnly = process.argv.includes("--check");
let totalBytes = 0;
let totalTris = 0;

for (const [id, fn] of RECIPES) {
  const outPath = path.join(outDir, `${id}.glb`);
  const res = writeOrCheckGlb(outPath, fn(), { checkOnly, quantize: true });
  totalBytes += res.bytes;
  totalTris += res.triangles;
  const tag = checkOnly ? "OK" : res.changed ? "WROTE" : "UNCHANGED";
  console.log(
    `  [${tag.padEnd(9)}] ${id}.glb  ${(res.bytes / 1024).toFixed(1).padStart(6)} KB  ${String(res.triangles).padStart(6)} tris  (${res.parts} parts)`,
  );
}

console.log(
  `\nTotal: ${RECIPES.length} .glb files | ${(totalBytes / 1024).toFixed(1)} KB (${(totalBytes / (1024 * 1024)).toFixed(2)} MB) | ${totalTris.toLocaleString()} tris`,
);
