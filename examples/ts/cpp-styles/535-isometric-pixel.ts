/**
 * 535 — Isometric Pixel Canal Lock
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Demonstrates Motion SDK's isometric pixel-art camera (`isometricPixelCam`),
 * hue-shifted 3-tone colour ramps (`pixelRamp` + `cel`), and low-res nearest-
 * neighbour pixel-art rendering with palette quantisation and crisp dark
 * internal depth/normal contours (`pixelArtPost`).
 */
import { pathToFileURL } from "node:url";
import {
  ambientOcclusion,
  cel,
  colorGrade,
  defineScene,
  isometricPixelCam,
  key,
  mesh,
  pixelArtPost,
  pixelRamp,
  track,
  type Node,
} from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// --- Diorama cutaway slab with individual raised brick courses & hanging grass ---
nodes.baseCore = {
  mesh: mesh({ box: { size: [11.4, 1.48, 6.2] } }, { material: "brickMortar" }),
  transform: { position: [0, -0.74, 0] },
};
nodes.baseTrim = {
  mesh: mesh({ box: { size: [11.75, 0.2, 6.55] } }, { material: "stoneDark" }),
  transform: { position: [0, -1.46, 0] },
};

// Staggered brick courses on front-left (+Z) cutaway wall
for (let row = 0; row < 4; row++) {
  const y = -1.24 + row * 0.34;
  const off = (row % 2) * 0.45;
  for (let col = 0; col < 12; col++) {
    const x = -5.25 + col * 0.92 + off;
    if (x > 5.3) continue;
    const mat = (row + col) % 3 === 0 ? "brickWarm" : (row + col) % 3 === 1 ? "brick" : "brickDeep";
    nodes[`brickF_${row}_${col}`] = {
      mesh: mesh({ box: { size: [0.82, 0.26, 0.16] } }, { material: mat }),
      transform: { position: [x, y, 3.12] },
    };
  }
}
// Staggered brick courses on front-right (+X) cutaway wall (split around the waterfall)
for (let row = 0; row < 4; row++) {
  const y = -1.24 + row * 0.34;
  const off = (row % 2) * 0.4;
  for (const [zStart, zEnd, tag] of [
    [-2.9, -1.05, "R"],
    [1.35, 2.95, "L"],
  ] as const) {
    let idx = 0;
    for (let z = zStart + off * 0.5; z < zEnd; z += 0.84) {
      const mat = (row + idx) % 2 === 0 ? "brick" : "brickDeep";
      nodes[`brickS_${tag}_${row}_${idx}`] = {
        mesh: mesh({ box: { size: [0.16, 0.26, 0.74] } }, { material: mat }),
        transform: { position: [5.72, y, z] },
      };
      idx++;
    }
  }
}

// --- Upper green grass banks + jagged overhanging turf tufts ---
nodes.bankFront = {
  mesh: mesh({ box: { size: [11.6, 0.44, 1.92] } }, { material: "grass" }),
  transform: { position: [0, 0.22, 2.2] },
};
nodes.bankBack = {
  mesh: mesh({ box: { size: [11.6, 0.58, 2.3] } }, { material: "grass" }),
  transform: { position: [0, 0.29, -2.02] },
};
// Overhanging grass & vine tufts along the front brick cutaway
for (let i = 0; i < 11; i++) {
  const x = -5.0 + i * 1.0;
  const h = 0.22 + (i % 3) * 0.14;
  nodes[`tuftF_${i}`] = {
    mesh: mesh({ box: { size: [0.55, h, 0.22] } }, { material: i % 2 === 0 ? "grass" : "foliage" }),
    transform: { position: [x, 0.02 - h * 0.35, 3.16] },
  };
}

// --- Stone canal quays & wooden dock bollards ---
nodes.quayFront = {
  mesh: mesh({ box: { size: [11.6, 0.5, 0.42] } }, { material: "stone" }),
  transform: { position: [0, 0.24, 1.26] },
};
nodes.quayBack = {
  mesh: mesh({ box: { size: [11.6, 0.62, 0.44] } }, { material: "stone" }),
  transform: { position: [0, 0.3, -0.92] },
};
// Golden quay bollards / lanterns
for (const [bx, bz, tag] of [
  [-4.4, 1.26, "f1"],
  [-1.35, 1.26, "f2"],
  [2.3, 1.26, "f3"],
  [4.8, 1.26, "f4"],
  [-3.8, -0.92, "b1"],
  [-1.2, -0.92, "b2"],
  [1.8, -0.92, "b3"],
  [4.5, -0.92, "b4"],
] as const) {
  nodes[`bollardBase_${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.14, height: 0.26, segments: 8 } }, { material: "stoneDark" }),
    transform: { position: [bx, 0.62, bz] },
  };
  nodes[`bollardGlow_${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.16, segments: 8 } }, { material: "lanternGold" }),
    transform: { position: [bx, 0.82, bz] },
  };
}

// --- Canal water, foam & ribbed pixel waterfall ---
nodes.waterUpper = {
  mesh: mesh({ box: { size: [6.2, 0.44, 2.02] } }, { material: "water" }),
  transform: { position: [-2.7, 0.18, 0.16] },
};
nodes.waterLower = {
  mesh: mesh({ box: { size: [5.6, 0.34, 2.02] } }, { material: "water" }),
  transform: { position: [3.0, 0.08, 0.16] },
};
nodes.waterfallBacking = {
  mesh: mesh({ box: { size: [0.24, 1.56, 2.02] } }, { material: "waterfallDeep" }),
  transform: { position: [5.68, -0.68, 0.16] },
};
// Vertical waterfall ribs for unmistakable pixel-art water streaks
for (let w = 0; w < 7; w++) {
  nodes[`wfRib_${w}`] = {
    mesh: mesh({ box: { size: [0.14, 1.52, 0.16] } }, { material: w % 2 === 0 ? "waterfall" : "water" }),
    transform: { position: [5.8, -0.68, -0.68 + w * 0.28] },
  };
}
nodes.waterFoamTop = {
  mesh: mesh({ box: { size: [0.36, 0.18, 2.0] } }, { material: "foam" }),
  transform: { position: [5.68, 0.22, 0.16] },
};
// Bright canal surface ripples & foam flecks
for (let i = 0; i < 6; i++) {
  nodes[`ripple_${i}`] = {
    mesh: mesh({ box: { size: [0.78, 0.04, 0.14] } }, { material: "foam" }),
    transform: { position: [-4.4 + i * 1.85, 0.27 + (i < 3 ? 0.13 : 0), -0.35 + (i % 3) * 0.45] },
  };
}

// --- Canal Lock Gates (swing open) + signal posts with glowing red lamps ---
nodes.lockPivotFront = { transform: { position: [0.35, 0.46, 1.1] } };
nodes.gateFront = {
  parent: "lockPivotFront",
  mesh: mesh({ box: { size: [0.26, 0.56, 1.04] } }, { material: "gateRed" }),
  transform: { position: [0, 0, -0.52] },
};
for (let s = 0; s < 3; s++) {
  nodes[`gateFS_${s}`] = {
    parent: "lockPivotFront",
    mesh: mesh({ box: { size: [0.3, 0.58, 0.18] } }, { material: "cream" }),
    transform: { position: [0, 0.01, -0.2 - s * 0.34] },
  };
}
nodes.lockPivotBack = { transform: { position: [0.35, 0.46, -0.78] } };
nodes.gateBack = {
  parent: "lockPivotBack",
  mesh: mesh({ box: { size: [0.26, 0.56, 1.04] } }, { material: "gateRed" }),
  transform: { position: [0, 0, 0.52] },
};
for (let s = 0; s < 3; s++) {
  nodes[`gateBS_${s}`] = {
    parent: "lockPivotBack",
    mesh: mesh({ box: { size: [0.3, 0.58, 0.18] } }, { material: "cream" }),
    transform: { position: [0, 0.01, 0.2 + s * 0.34] },
  };
}
for (const [side, pz] of [
  ["F", 1.32],
  ["B", -0.96],
] as const) {
  nodes[`signalPost_${side}`] = {
    mesh: mesh({ box: { size: [0.34, 1.25, 0.34] } }, { material: "stoneDark" }),
    transform: { position: [0.35, 0.96, pz] },
  };
  nodes[`signalHead_${side}`] = {
    mesh: mesh({ box: { size: [0.42, 0.44, 0.42] } }, { material: "stoneDark" }),
    transform: { position: [0.35, 1.62, pz] },
  };
  nodes[`signalLamp_${side}`] = {
    mesh: mesh({ sphere: { radius: 0.2, segments: 8 } }, { material: "lampRed" }),
    transform: { position: [0.35, 1.62, pz] },
  };
}

// --- Detailed Canal Paddle Boat ---
nodes.boat = { transform: { position: [-2.6, 0.44, 0.16] } };
nodes.boatHull = {
  parent: "boat",
  mesh: mesh({ box: { size: [3.2, 0.56, 1.32] } }, { material: "hull" }),
  transform: { position: [0, 0.18, 0] },
};
nodes.boatBow = {
  parent: "boat",
  mesh: mesh({ box: { size: [0.72, 0.52, 0.96] } }, { material: "hull" }),
  transform: { position: [1.65, 0.16, 0] },
};
nodes.boatBowTip = {
  parent: "boat",
  mesh: mesh({ box: { size: [0.42, 0.48, 0.56] } }, { material: "cream" }),
  transform: { position: [2.04, 0.18, 0] },
};
nodes.boatTrim = {
  parent: "boat",
  mesh: mesh({ box: { size: [3.45, 0.14, 1.38] } }, { material: "cream" }),
  transform: { position: [0.1, 0.44, 0] },
};
nodes.boatDeck = {
  parent: "boat",
  mesh: mesh({ box: { size: [3.2, 0.12, 1.24] } }, { material: "wood" }),
  transform: { position: [0.05, 0.48, 0] },
};
nodes.boatCabin = {
  parent: "boat",
  mesh: mesh({ box: { size: [2.05, 0.72, 1.04] } }, { material: "cabin" }),
  transform: { position: [-0.25, 0.88, 0] },
};
nodes.boatCabinRoof = {
  parent: "boat",
  mesh: mesh({ box: { size: [2.25, 0.18, 1.18] } }, { material: "roof" }),
  transform: { position: [-0.25, 1.3, 0] },
};
nodes.boatCabinTrim = {
  parent: "boat",
  mesh: mesh({ box: { size: [2.15, 0.1, 1.12] } }, { material: "cream" }),
  transform: { position: [-0.25, 1.2, 0] },
};
// Row of glowing teal-glass cabin windows on both sides + bow
for (let i = 0; i < 5; i++) {
  nodes[`boatWinF_${i}`] = {
    parent: "boat",
    mesh: mesh({ box: { size: [0.24, 0.3, 1.1] } }, { material: "windowTeal" }),
    transform: { position: [-0.98 + i * 0.36, 0.88, 0] },
  };
}
nodes.boatWinFront = {
  parent: "boat",
  mesh: mesh({ box: { size: [0.14, 0.3, 0.66] } }, { material: "windowTeal" }),
  transform: { position: [0.76, 0.88, 0] },
};
// Spinning stern paddle wheel!
nodes.paddlePivot = { parent: "boat", transform: { position: [-1.72, 0.34, 0] } };
nodes.paddleHub = {
  parent: "paddlePivot",
  mesh: mesh({ cylinder: { radius: 0.16, height: 1.08, segments: 8 } }, { material: "stoneDark" }),
  transform: { position: [0, 0, 0], rotation: [90, 0, 0] },
};
for (let p = 0; p < 6; p++) {
  const ang = p * 30;
  nodes[`paddleBlade_${p}`] = {
    parent: "paddlePivot",
    mesh: mesh({ box: { size: [0.12, 0.92, 0.96] } }, { material: p % 2 === 0 ? "wood" : "gold" }),
    transform: { position: [0, 0, 0], rotation: [0, 0, ang] },
  };
}
// Stern red/cream flag
nodes.flagPole = {
  parent: "boat",
  mesh: mesh({ cylinder: { radius: 0.04, height: 0.9, segments: 6 } }, { material: "stoneDark" }),
  transform: { position: [-1.45, 1.45, 0], rotation: [0, 0, 22] },
};
nodes.flagCloth = {
  parent: "boat",
  mesh: mesh({ box: { size: [0.5, 0.28, 0.06] } }, { material: "gateRed" }),
  transform: { position: [-1.72, 1.82, 0] },
};
// Smokestack + 3-puff cream smoke column
nodes.boatChimney = {
  parent: "boat",
  mesh: mesh({ cylinder: { radius: 0.2, height: 0.72, segments: 8 } }, { material: "stoneDark" }),
  transform: { position: [0.15, 1.66, 0] },
};
nodes.boatChimneyRing = {
  parent: "boat",
  mesh: mesh({ cylinder: { radius: 0.24, height: 0.14, segments: 8 } }, { material: "gold" }),
  transform: { position: [0.15, 1.86, 0] },
};
nodes.steam1 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.26, segments: 8 } }, { material: "cream" }),
  transform: { position: [0.02, 2.24, -0.05] },
};
nodes.steam2 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.34, segments: 8 } }, { material: "cream" }),
  transform: { position: [-0.28, 2.66, -0.08] },
};
nodes.steam3 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.24, segments: 8 } }, { material: "cream" }),
  transform: { position: [-0.62, 2.98, -0.1] },
};
// Trailing foam wake behind paddle wheel
for (let k = 0; k < 3; k++) {
  nodes[`boatWake_${k}`] = {
    parent: "boat",
    mesh: mesh({ box: { size: [0.46, 0.05, 0.9 - k * 0.18] } }, { material: "foam" }),
    transform: { position: [-2.18 - k * 0.52, -0.08, 0] },
  };
}

// --- Detailed Lock-Keeper's Cottage with tiled terracotta roof & teal door ---
nodes.house = { transform: { position: [2.25, 0.58, -2.05] } };
nodes.houseBody = {
  parent: "house",
  mesh: mesh({ box: { size: [2.55, 1.68, 1.95] } }, { material: "cream" }),
  transform: { position: [0, 0.84, 0] },
};
nodes.housePlinth = {
  parent: "house",
  mesh: mesh({ box: { size: [2.66, 0.28, 2.06] } }, { material: "brick" }),
  transform: { position: [0, 0.14, 0] },
};
// Pitched roof slopes + explicit stepped terracotta tile ridges!
nodes.roofL = {
  parent: "house",
  mesh: mesh({ box: { size: [2.85, 0.24, 1.56] } }, { material: "roof" }),
  transform: { position: [0, 2.08, 0.56], rotation: [42, 0, 0] },
};
nodes.roofR = {
  parent: "house",
  mesh: mesh({ box: { size: [2.85, 0.24, 1.56] } }, { material: "roofDeep" }),
  transform: { position: [0, 2.08, -0.56], rotation: [-42, 0, 0] },
};
for (let rt = 0; rt < 6; rt++) {
  nodes[`roofTileF_${rt}`] = {
    parent: "house",
    mesh: mesh({ box: { size: [0.14, 0.28, 1.54] } }, { material: "roofDeep" }),
    transform: { position: [-1.12 + rt * 0.45, 2.12, 0.58], rotation: [42, 0, 0] },
  };
}
nodes.roofRidge = {
  parent: "house",
  mesh: mesh({ box: { size: [2.92, 0.22, 0.28] } }, { material: "roofDeep" }),
  transform: { position: [0, 2.66, 0] },
};
// Flush gable walls strictly inside the roof envelope
nodes.roofGableF = {
  parent: "house",
  mesh: mesh({ cylinder: { radius: 0.9, height: 2.5, segments: 3 } }, { material: "cream" }),
  transform: { position: [0, 1.92, 0], rotation: [0, 0, 90] },
};
nodes.houseChimney = {
  parent: "house",
  mesh: mesh({ box: { size: [0.46, 1.15, 0.46] } }, { material: "stoneDark" }),
  transform: { position: [-0.55, 2.75, -0.62] },
};
nodes.houseChimneyCap = {
  parent: "house",
  mesh: mesh({ box: { size: [0.56, 0.14, 0.56] } }, { material: "brick" }),
  transform: { position: [-0.55, 3.34, -0.62] },
};
// Framed teal door & warm windows on front + side
nodes.houseDoorFrame = {
  parent: "house",
  mesh: mesh({ box: { size: [0.64, 1.02, 0.12] } }, { material: "wood" }),
  transform: { position: [-0.35, 0.56, 0.96] },
};
nodes.houseDoor = {
  parent: "house",
  mesh: mesh({ box: { size: [0.48, 0.88, 0.16] } }, { material: "doorTeal" }),
  transform: { position: [-0.35, 0.52, 0.97] },
};
nodes.houseWin1 = {
  parent: "house",
  mesh: mesh({ box: { size: [0.52, 0.54, 0.14] } }, { material: "windowGlow" }),
  transform: { position: [0.62, 0.88, 0.97] },
};
nodes.houseWin1Sill = {
  parent: "house",
  mesh: mesh({ box: { size: [0.62, 0.1, 0.2] } }, { material: "wood" }),
  transform: { position: [0.62, 0.6, 1.0] },
};
nodes.houseWinSide = {
  parent: "house",
  mesh: mesh({ box: { size: [0.14, 0.54, 0.56] } }, { material: "windowGlow" }),
  transform: { position: [1.28, 0.96, 0.05] },
};
nodes.houseWinAttic = {
  parent: "house",
  mesh: mesh({ box: { size: [0.14, 0.38, 0.38] } }, { material: "windowGlow" }),
  transform: { position: [1.28, 1.88, 0.0] },
};

// --- Lush multi-lobe pixel trees with orange fruit dots ---
const treePos: Array<[number, number, number]> = [
  [-4.4, 0.58, -2.18],
  [-2.65, 0.58, -2.12],
  [-0.95, 0.58, -2.06],
  [4.35, 0.58, -1.78],
];
treePos.forEach(([tx, ty, tz], idx) => {
  nodes[`trunk_${idx}`] = {
    mesh: mesh({ cylinder: { radius: 0.22, height: 1.05, segments: 6 } }, { material: "wood" }),
    transform: { position: [tx, ty + 0.52, tz] },
  };
  nodes[`crownA_${idx}`] = {
    mesh: mesh({ sphere: { radius: 0.84, segments: 10 } }, { material: "foliage" }),
    transform: { position: [tx, ty + 1.48, tz] },
  };
  nodes[`crownB_${idx}`] = {
    mesh: mesh({ sphere: { radius: 0.62, segments: 8 } }, { material: "foliageBright" }),
    transform: { position: [tx - 0.3, ty + 1.82, tz + 0.18] },
  };
  nodes[`crownC_${idx}`] = {
    mesh: mesh({ sphere: { radius: 0.52, segments: 8 } }, { material: "foliage" }),
    transform: { position: [tx + 0.42, ty + 1.32, tz - 0.18] },
  };
  // Bright orange fruit pixels peeking out of canopy
  for (let f = 0; f < 3; f++) {
    nodes[`fruit_${idx}_${f}`] = {
      mesh: mesh({ sphere: { radius: 0.11, segments: 6 } }, { material: "lanternGold" }),
      transform: {
        position: [
          tx - 0.38 + f * 0.36,
          ty + 1.35 + (f % 2) * 0.35,
          tz + 0.68 - (f % 2) * 0.12,
        ],
      },
    };
  }
});

// --- Crisp white picket fences on both front bank and beside cottage ---
for (let i = 0; i < 19; i++) {
  const fx = -5.1 + i * 0.56;
  if (Math.abs(fx - 0.35) < 0.72) continue;
  nodes[`picketF_${i}`] = {
    mesh: mesh({ box: { size: [0.14, 0.52, 0.14] } }, { material: "cream" }),
    transform: { position: [fx, 0.72, 1.56] },
  };
}
nodes.fenceRailFL = {
  mesh: mesh({ box: { size: [4.8, 0.1, 0.1] } }, { material: "cream" }),
  transform: { position: [-2.8, 0.76, 1.56] },
};
nodes.fenceRailFR = {
  mesh: mesh({ box: { size: [4.2, 0.1, 0.1] } }, { material: "cream" }),
  transform: { position: [3.2, 0.76, 1.56] },
};
for (let i = 0; i < 5; i++) {
  nodes[`picketB_${i}`] = {
    mesh: mesh({ box: { size: [0.14, 0.5, 0.14] } }, { material: "cream" }),
    transform: { position: [3.6 + i * 0.42, 0.82, -0.96] },
  };
}
nodes.fenceRailB = {
  mesh: mesh({ box: { size: [1.9, 0.1, 0.1] } }, { material: "cream" }),
  transform: { position: [4.44, 0.86, -0.96] },
};

// --- Lush flower beds with red, yellow & orange pixel blooms along front bank ---
const bedCenters = [-4.0, -2.0, 2.3, 4.1];
bedCenters.forEach((bx, bi) => {
  nodes[`hedge_${bi}`] = {
    mesh: mesh({ box: { size: [1.55, 0.3, 0.82] } }, { material: "foliage" }),
    transform: { position: [bx, 0.56, 2.45] },
  };
  const bloomMats = ["gateRed", "lanternGold", "cabin", "cream"] as const;
  for (let b = 0; b < 6; b++) {
    nodes[`bloom_${bi}_${b}`] = {
      mesh: mesh({ box: { size: [0.22, 0.22, 0.22] } }, { material: bloomMats[(bi + b) % 4] }),
      transform: {
        position: [bx - 0.56 + (b % 3) * 0.56, 0.74 + (b % 2) * 0.06, 2.24 + Math.floor(b / 3) * 0.42],
      },
    };
  }
});

const scene = defineScene({
  camera: isometricPixelCam({
    target: [0.2, 0.35, 0.05],
    distance: 20,
    height: 9.2,
    azimuth: 45,
    elevation: 28,
  }),
  environment: {
    background: { solid: "#f5dbca" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.22,
    lights: {
      sun: {
        directional: {
          direction: [-0.62, -0.78, -0.35],
          color: "#fff3d6",
          intensity: 1.95,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.65, -0.25, 0.65],
          color: "#9ec2e8",
          intensity: 0.45,
        },
      },
    },
  },
  materials: {
    brickMortar: cel({ ramp: ["#3c2426", "#5c3634", "#7a4a42"], thresholds: [0.24, 0.68] }),
    brick: cel({ ramp: pixelRamp("#a85d44"), thresholds: [0.22, 0.68] }),
    brickWarm: cel({ ramp: pixelRamp("#c4764c"), thresholds: [0.22, 0.68] }),
    brickDeep: cel({ ramp: pixelRamp("#824438"), thresholds: [0.22, 0.68] }),
    stone: cel({ ramp: pixelRamp("#dccfb8"), thresholds: [0.22, 0.68] }),
    stoneDark: cel({ ramp: ["#261d2b", "#45374a", "#665568"], thresholds: [0.2, 0.66] }),
    grass: cel({ ramp: pixelRamp("#6db843"), thresholds: [0.2, 0.66] }),
    foliage: cel({ ramp: pixelRamp("#438f39"), thresholds: [0.2, 0.65] }),
    foliageBright: cel({ ramp: pixelRamp("#85cc47"), thresholds: [0.2, 0.65] }),
    water: cel({ ramp: ["#268fa8", "#48c2d6", "#8be7f2"], thresholds: [0.22, 0.72], specular_cutoff: 0.72, specular_strength: 0.4 }),
    waterfall: cel({ ramp: ["#23809a", "#3db2ca", "#7de0f0"], thresholds: [0.22, 0.7] }),
    waterfallDeep: cel({ ramp: ["#1a5e78", "#2b86a3", "#4cb2cc"], thresholds: [0.22, 0.7] }),
    foam: cel({ ramp: ["#c8eff5", "#eefbfc", "#ffffff"], thresholds: [0.25, 0.7] }),
    hull: cel({ ramp: pixelRamp("#9c332d"), thresholds: [0.2, 0.68] }),
    cabin: cel({ ramp: pixelRamp("#dc5e3c"), thresholds: [0.2, 0.68] }),
    roof: cel({ ramp: pixelRamp("#e65438"), thresholds: [0.2, 0.68] }),
    roofDeep: cel({ ramp: pixelRamp("#b83a2b"), thresholds: [0.2, 0.68] }),
    cream: cel({ ramp: ["#d4bea3", "#f6ebd4", "#fffaf0"], thresholds: [0.2, 0.68] }),
    wood: cel({ ramp: pixelRamp("#8c5534"), thresholds: [0.22, 0.68] }),
    gold: cel({ ramp: pixelRamp("#f2b638"), thresholds: [0.2, 0.66] }),
    lanternGold: cel({ color: "#ffd84d", emissive: "#ffbe26", emissiveIntensity: 0.85, ramp: ["#d48a20", "#ffd84d", "#fff6b0"] }),
    gateRed: cel({ ramp: pixelRamp("#d93c34"), thresholds: [0.2, 0.66] }),
    doorTeal: cel({ ramp: pixelRamp("#227c7d"), thresholds: [0.2, 0.66] }),
    windowTeal: cel({ color: "#80e8ec", emissive: "#48ccd6", emissiveIntensity: 0.55, ramp: ["#2e9ca8", "#80e8ec", "#d2fbfc"] }),
    windowGlow: cel({ color: "#ffe58c", emissive: "#ffd252", emissiveIntensity: 0.9, ramp: ["#e8b552", "#ffe58c", "#fff8cf"] }),
    lampRed: cel({ color: "#ff3b30", emissive: "#ff3b30", emissiveIntensity: 1.5, ramp: ["#991c18", "#ff3b30", "#ffa89e"] }),
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0,
    tone_mapping: "none",
    ao: ambientOcclusion({ strength: 0.5, radius: 0.85, bias: 0.03, power: 1.3, contactShadows: 0.4, contactLength: 0.5 }),
    grade: colorGrade({
      contrast: 1.0,
      saturation: 1.04,
    }),
    pixel_art: pixelArtPost({
      size: 5,
      supersample: 1,
      levels: 14,
      dither: 0,
      outline: 0.98,
      depthContour: 1.0,
      depthThreshold: 0.015,
      contourColor: "#1d1424",
    }),
  },
  timeline: {
    duration: 6,
    tracks: {
      gateF: track("lockPivotFront", "rotation", [
        key(0, [0, 0, 0]),
        key(1.9, [0, 0, 0]),
        key(3.1, [0, -76, 0], "ease_in_out_cubic"),
        key(5.4, [0, -76, 0]),
        key(6, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      gateB: track("lockPivotBack", "rotation", [
        key(0, [0, 0, 0]),
        key(1.9, [0, 0, 0]),
        key(3.1, [0, 76, 0], "ease_in_out_cubic"),
        key(5.4, [0, 76, 0]),
        key(6, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      boatPos: track("boat", "position", [
        key(0, [-2.85, 0.44, 0.16]),
        key(2.5, [-2.6, 0.44, 0.16], "ease_in_out_cubic"),
        key(4.6, [1.85, 0.34, 0.16], "ease_in_out_cubic"),
        key(6, [2.75, 0.33, 0.16], "ease_out_cubic"),
      ]),
      paddleSpin: track("paddlePivot", "rotation", [
        key(0, [0, 0, 0]),
        key(6, [0, 0, -720]),
      ]),
      steam1Pos: track("steam1", "position", [
        key(0, [0.02, 2.24, -0.05]),
        key(1.5, [-0.08, 2.45, -0.05], "ease_in_out_cubic"),
        key(3.0, [0.02, 2.24, -0.05], "ease_in_out_cubic"),
        key(4.5, [-0.08, 2.46, -0.05], "ease_in_out_cubic"),
        key(6.0, [0.02, 2.24, -0.05], "ease_in_out_cubic"),
      ]),
      steam2Pos: track("steam2", "position", [
        key(0, [-0.28, 2.66, -0.08]),
        key(1.5, [-0.45, 2.9, -0.08], "ease_in_out_cubic"),
        key(3.0, [-0.28, 2.66, -0.08], "ease_in_out_cubic"),
        key(4.5, [-0.46, 2.92, -0.08], "ease_in_out_cubic"),
        key(6.0, [-0.28, 2.66, -0.08], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
