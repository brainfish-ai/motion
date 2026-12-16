/**
 * 535 — Isometric Pixel Canal Lock
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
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

const MODEL = "/showcase/cpp-styles/535.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

const nodes: Record<string, Node> = {};

// --- Broader, Flatter Diorama Cutaway with ~65% WIDER Exposed Canal & Lower Foreground Embankment! ---
nodes.baseCore = {
  mesh: mesh({ box: { size: [12.0, 0.78, 6.6] } }, { material: "brickMortar" }),
  transform: { position: [0, -0.39, 0] },
};
nodes.baseTrim = {
  mesh: mesh({ box: { size: [12.3, 0.12, 6.9] } }, { material: "stoneDark" }),
  transform: { position: [0, -0.78, 0] },
};

// Staggered warm masonry courses on front-left (+Z) cutaway wall
for (let row = 0; row < 2; row++) {
  const y = -0.58 + row * 0.34;
  const off = (row % 2) * 0.45;
  for (let col = 0; col < 12; col++) {
    const x = -5.5 + col * 0.96 + off;
    if (x > 5.6) continue;
    const mat = (row + col) % 3 === 0 ? "brickWarm" : (row + col) % 3 === 1 ? "brick" : "brickDeep";
    nodes[`brickF_${row}_${col}`] = {
      mesh: mesh({ box: { size: [0.84, 0.24, 0.14] } }, { material: mat }),
      transform: { position: [x, y, 3.32] },
    };
  }
}
// Front-right (+X) cutaway wall split widely around the broadened ~70px waterfall!
for (let row = 0; row < 2; row++) {
  const y = -0.58 + row * 0.34;
  for (const [zStart, zEnd, tag] of [
    [-3.1, -1.65, "R"],
    [1.95, 3.1, "L"],
  ] as const) {
    let idx = 0;
    for (let z = zStart; z < zEnd; z += 0.84) {
      const mat = (row + idx) % 2 === 0 ? "brick" : "brickDeep";
      nodes[`brickS_${tag}_${row}_${idx}`] = {
        mesh: mesh({ box: { size: [0.14, 0.24, 0.72] } }, { material: mat }),
        transform: { position: [6.02, y, z] },
      };
      idx++;
    }
  }
}

// --- Lower, Slimmer Foreground Embankment so Navigable Open Canal Dominates the Composition! ---
nodes.bankFront = {
  mesh: mesh({ box: { size: [12.1, 0.28, 1.32] } }, { material: "grass" }),
  transform: { position: [0, 0.14, 2.66] },
};
nodes.bankBack = {
  mesh: mesh({ box: { size: [12.1, 0.48, 2.15] } }, { material: "grass" }),
  transform: { position: [0, 0.24, -2.26] },
};
for (let i = 0; i < 11; i++) {
  const x = -5.2 + i * 1.04;
  const h = 0.16 + (i % 3) * 0.1;
  nodes[`tuftF_${i}`] = {
    mesh: mesh({ box: { size: [0.54, h, 0.2] } }, { material: i % 2 === 0 ? "grass" : "foliage" }),
    transform: { position: [x, 0.02 - h * 0.3, 3.36] },
  };
}

// --- Stone Quays & Warm Lantern Bollards ---
nodes.quayFront = {
  mesh: mesh({ box: { size: [12.1, 0.34, 0.38] } }, { material: "stone" }),
  transform: { position: [0, 0.17, 1.88] },
};
nodes.quayBack = {
  mesh: mesh({ box: { size: [12.1, 0.52, 0.4] } }, { material: "stone" }),
  transform: { position: [0, 0.26, -1.32] },
};
for (const [bx, bz, tag] of [
  [-4.6, 1.88, "f1"],
  [-1.4, 1.88, "f2"],
  [2.4, 1.88, "f3"],
  [5.0, 1.88, "f4"],
  [-4.0, -1.32, "b1"],
  [-1.2, -1.32, "b2"],
  [1.9, -1.32, "b3"],
  [4.8, -1.32, "b4"],
] as const) {
  nodes[`bollardBase_${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.12, height: 0.24, segments: 8 } }, { material: "stoneDark" }),
    transform: { position: [bx, 0.48, bz] },
  };
  nodes[`bollardGlow_${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.14, segments: 8 } }, { material: "lanternGold" }),
    transform: { position: [bx, 0.66, bz] },
  };
}

// --- Widened Open Turquoise-Blue Canal Water (~3.15 units wide!) + Multi-Ribbed Waterfall ---
nodes.waterUpper = {
  mesh: mesh({ box: { size: [6.4, 0.34, 3.16] } }, { material: "water" }),
  transform: { position: [-2.8, 0.12, 0.28] },
};
nodes.waterLower = {
  mesh: mesh({ box: { size: [5.9, 0.26, 3.16] } }, { material: "water" }),
  transform: { position: [3.15, 0.04, 0.28] },
};
nodes.waterfallBacking = {
  mesh: mesh({ box: { size: [0.22, 0.92, 3.16] } }, { material: "waterfallDeep" }),
  transform: { position: [5.98, -0.34, 0.28] },
};
for (let w = 0; w < 11; w++) {
  nodes[`wfRib_${w}`] = {
    mesh: mesh({ box: { size: [0.14, 0.88, 0.18] } }, { material: w % 2 === 0 ? "waterfall" : "water" }),
    transform: { position: [6.08, -0.34, -1.12 + w * 0.28] },
  };
}
nodes.waterFoamTop = {
  mesh: mesh({ box: { size: [0.34, 0.16, 3.12] } }, { material: "foam" }),
  transform: { position: [5.98, 0.16, 0.28] },
};
// Crisp horizontal cyan/white ripple streaks across the wide open water
for (let i = 0; i < 12; i++) {
  nodes[`ripple_${i}`] = {
    mesh: mesh({ box: { size: [0.72 + (i % 3) * 0.25, 0.03, 0.13] } }, { material: "foam" }),
    transform: { position: [-5.0 + i * 0.96, 0.2 + (i < 6 ? 0.1 : 0), -0.95 + (i % 4) * 0.72] },
  };
}

// --- Bold Red & White Striped Canal Lock Gates ---
nodes.lockPivotFront = { transform: { position: [0.35, 0.36, 1.72] } };
nodes.gateFront = {
  parent: "lockPivotFront",
  mesh: mesh({ box: { size: [0.26, 0.56, 1.56] } }, { material: "gateRed" }),
  transform: { position: [0, 0, -0.78] },
};
for (let s = 0; s < 4; s++) {
  nodes[`gateFS_${s}`] = {
    parent: "lockPivotFront",
    mesh: mesh({ box: { size: [0.3, 0.58, 0.2] } }, { material: "cream" }),
    transform: { position: [0, 0.01, -0.22 - s * 0.38] },
  };
}
nodes.lockPivotBack = { transform: { position: [0.35, 0.36, -1.16] } };
nodes.gateBack = {
  parent: "lockPivotBack",
  mesh: mesh({ box: { size: [0.26, 0.56, 1.56] } }, { material: "gateRed" }),
  transform: { position: [0, 0, 0.78] },
};
for (let s = 0; s < 4; s++) {
  nodes[`gateBS_${s}`] = {
    parent: "lockPivotBack",
    mesh: mesh({ box: { size: [0.3, 0.58, 0.2] } }, { material: "cream" }),
    transform: { position: [0, 0.01, 0.22 + s * 0.38] },
  };
}
for (const [side, pz] of [
  ["F", 1.92],
  ["B", -1.36],
] as const) {
  nodes[`signalPost_${side}`] = {
    mesh: mesh({ box: { size: [0.16, 1.04, 0.16] } }, { material: "stoneDark" }),
    transform: { position: [0.35, 0.76, pz] },
  };
  nodes[`signalLamp_${side}`] = {
    mesh: mesh({ sphere: { radius: 0.15, segments: 8 } }, { material: "lampRed" }),
    transform: { position: [0.35, 1.32, pz] },
  };
}

// --- Tapered Rounded-Bow Canal Boat (loaded from 535.glb!) + Spinning Stern Paddle + Expanding Smoke & Curling Wake ---
nodes.boat = { transform: { position: [-2.6, 0.34, 0.28] } };
nodes.boatHull = {
  parent: "boat",
  mesh: mesh(part("boat_hull"), { material: "hull" }),
  transform: { position: [0, 0, 0], scale: [1.08, 1.08, 1.08] },
};
nodes.boatCabin = {
  parent: "boat",
  mesh: mesh(part("boat_cabin"), { material: "cabin" }),
  transform: { position: [0, 0, 0], scale: [1.08, 1.08, 1.08] },
};
for (let i = 0; i < 4; i++) {
  nodes[`boatWinF_${i}`] = {
    parent: "boat",
    mesh: mesh({ box: { size: [0.24, 0.28, 1.16] } }, { material: "windowTeal" }),
    transform: { position: [-0.88 + i * 0.42, 0.94, 0] },
  };
}
nodes.paddlePivot = { parent: "boat", transform: { position: [-1.85, 0.28, 0] } };
for (let p = 0; p < 6; p++) {
  nodes[`paddleBlade_${p}`] = {
    parent: "paddlePivot",
    mesh: mesh({ box: { size: [0.12, 0.88, 0.96] } }, { material: p % 2 === 0 ? "wood" : "gold" }),
    transform: { position: [0, 0, 0], rotation: [0, 0, p * 30] },
  };
}
nodes.steam1 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.26, segments: 8 } }, { material: "cream" }),
  transform: { position: [0.32, 2.38, -0.05] },
};
nodes.steam2 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.36, segments: 8 } }, { material: "cream" }),
  transform: { position: [-0.05, 2.8, -0.08] },
};
nodes.steam3 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.28, segments: 8 } }, { material: "cream" }),
  transform: { position: [-0.46, 3.12, -0.1] },
};
for (let k = 0; k < 4; k++) {
  nodes[`boatWake_${k}`] = {
    parent: "boat",
    mesh: mesh({ box: { size: [0.56, 0.05, 1.15 - k * 0.18] } }, { material: "foam" }),
    transform: { position: [-2.28 - k * 0.56, -0.04, 0] },
  };
}

// --- Luminous Coral-Roofed Lock-Keeper's Cottage ---
nodes.house = { transform: { position: [2.4, 0.48, -2.35] } };
nodes.houseBody = {
  parent: "house",
  mesh: mesh({ box: { size: [2.5, 1.56, 1.85] } }, { material: "cream" }),
  transform: { position: [0, 0.78, 0] },
};
nodes.roofL = {
  parent: "house",
  mesh: mesh({ box: { size: [2.85, 0.24, 1.52] } }, { material: "roof" }),
  transform: { position: [0, 1.94, 0.54], rotation: [42, 0, 0] },
};
nodes.roofR = {
  parent: "house",
  mesh: mesh({ box: { size: [2.85, 0.24, 1.52] } }, { material: "roofDeep" }),
  transform: { position: [0, 1.94, -0.54], rotation: [-42, 0, 0] },
};
nodes.roofGableF = {
  parent: "house",
  mesh: mesh({ cylinder: { radius: 0.86, height: 2.46, segments: 3 } }, { material: "cream" }),
  transform: { position: [0, 1.78, 0], rotation: [0, 0, 90] },
};
nodes.houseChimney = {
  parent: "house",
  mesh: mesh({ box: { size: [0.4, 0.96, 0.4] } }, { material: "stoneDark" }),
  transform: { position: [-0.55, 2.55, -0.58] },
};
nodes.houseDoor = {
  parent: "house",
  mesh: mesh({ box: { size: [0.48, 0.84, 0.16] } }, { material: "doorTeal" }),
  transform: { position: [-0.35, 0.48, 0.92] },
};
nodes.houseWin1 = {
  parent: "house",
  mesh: mesh({ box: { size: [0.5, 0.5, 0.14] } }, { material: "windowGlow" }),
  transform: { position: [0.62, 0.84, 0.92] },
};
nodes.houseWinSide = {
  parent: "house",
  mesh: mesh({ box: { size: [0.14, 0.5, 0.52] } }, { material: "windowGlow" }),
  transform: { position: [1.26, 0.88, 0.05] },
};

// --- Irregular Multi-Lobed Fruit Trees (loaded from 535.glb tree_crown — shorter trunks so treetops stay below top header!) ---
const treePos: Array<[number, number, number]> = [
  [-4.6, 0.46, -2.42],
  [-2.8, 0.46, -2.35],
  [-1.0, 0.46, -2.28],
  [4.55, 0.46, -2.05],
];
treePos.forEach(([tx, ty, tz], idx) => {
  nodes[`trunk_${idx}`] = {
    mesh: mesh({ cylinder: { radius: 0.2, height: 0.72, segments: 6 } }, { material: "wood" }),
    transform: { position: [tx, ty + 0.36, tz] },
  };
  nodes[`crown_${idx}`] = {
    mesh: mesh(part("tree_crown"), { material: idx % 2 === 0 ? "foliage" : "foliageBright" }),
    transform: { position: [tx, ty + 1.15, tz], rotation: [0, idx * 65, 0], scale: [1.0, 0.92, 1.0] },
  };
  for (let f = 0; f < 4; f++) {
    nodes[`fruit_${idx}_${f}`] = {
      mesh: mesh({ sphere: { radius: 0.11, segments: 6 } }, { material: "lanternGold" }),
      transform: {
        position: [tx - 0.42 + f * 0.28, ty + 1.08 + (f % 2) * 0.34, tz + 0.72 - (f % 2) * 0.12],
      },
    };
  }
});

// Crisp cream picket fence & bright scattered flower dots along slimmer front bank
for (let i = 0; i < 18; i++) {
  const fx = -5.2 + i * 0.6;
  if (Math.abs(fx - 0.35) < 0.75) continue;
  nodes[`picketF_${i}`] = {
    mesh: mesh({ box: { size: [0.13, 0.44, 0.13] } }, { material: "cream" }),
    transform: { position: [fx, 0.5, 2.2] },
  };
}
nodes.fenceRailFL = {
  mesh: mesh({ box: { size: [4.9, 0.09, 0.09] } }, { material: "cream" }),
  transform: { position: [-2.85, 0.54, 2.2] },
};
nodes.fenceRailFR = {
  mesh: mesh({ box: { size: [4.4, 0.09, 0.09] } }, { material: "cream" }),
  transform: { position: [3.3, 0.54, 2.2] },
};
const bloomMats = ["gateRed", "lanternGold", "cabin", "cream"] as const;
for (let b = 0; b < 18; b++) {
  const bx = -5.0 + b * 0.58;
  nodes[`bloom_${b}`] = {
    mesh: mesh({ box: { size: [0.2, 0.2, 0.2] } }, { material: bloomMats[b % 4] }),
    transform: { position: [bx, 0.38, 2.68 + (b % 3 - 1) * 0.22] },
  };
}

const scene = defineScene({
  camera: isometricPixelCam({
    target: [0.15, 0.35, 0.1],
    distance: 20,
    height: 10.0,
    azimuth: 44,
    elevation: 28,
  }),
  environment: {
    background: { solid: "#f6dcca" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.26,
    lights: {
      sun: {
        directional: {
          direction: [-0.62, -0.78, -0.35],
          color: "#fff5dc",
          intensity: 1.95,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.65, -0.25, 0.65],
          color: "#a8c2e8",
          intensity: 0.5,
        },
      },
    },
  },
  materials: {
    brickMortar: cel({ ramp: ["#543844", "#764e54", "#966664"], thresholds: [0.24, 0.68] }),
    brick: cel({ ramp: pixelRamp("#b86b54"), thresholds: [0.22, 0.68] }),
    brickWarm: cel({ ramp: pixelRamp("#d2845e"), thresholds: [0.22, 0.68] }),
    brickDeep: cel({ ramp: pixelRamp("#92524c"), thresholds: [0.22, 0.68] }),
    stone: cel({ ramp: pixelRamp("#e2d4be"), thresholds: [0.22, 0.68] }),
    stoneDark: cel({ ramp: ["#2c2848", "#484266", "#6a6286"], thresholds: [0.2, 0.66] }),
    grass: cel({ ramp: pixelRamp("#76b848"), thresholds: [0.2, 0.66] }),
    foliage: cel({ ramp: pixelRamp("#489240"), thresholds: [0.2, 0.65] }),
    foliageBright: cel({ ramp: pixelRamp("#8cc84c"), thresholds: [0.2, 0.65] }),
    // Deeper turquoise/blue-green canal water (#278CA2 -> #54BCBE)!
    water: cel({ ramp: ["#278ca2", "#54bcbe", "#a4f0f4"], thresholds: [0.22, 0.72], specular_cutoff: 0.72, specular_strength: 0.42 }),
    waterfall: cel({ ramp: ["#2688a0", "#4cb8c4", "#96ecf2"], thresholds: [0.22, 0.7] }),
    waterfallDeep: cel({ ramp: ["#1e6884", "#3296ac", "#64c6d4"], thresholds: [0.22, 0.7] }),
    foam: cel({ ramp: ["#c8eff5", "#eefbfc", "#ffffff"], thresholds: [0.25, 0.7] }),
    hull: cel({ ramp: pixelRamp("#c44238"), thresholds: [0.2, 0.68] }),
    cabin: cel({ ramp: pixelRamp("#f0744e"), thresholds: [0.2, 0.68] }),
    roof: cel({ ramp: pixelRamp("#f66e4c"), thresholds: [0.2, 0.68] }),
    roofDeep: cel({ ramp: pixelRamp("#d24e3c"), thresholds: [0.2, 0.68] }),
    cream: cel({ ramp: ["#dac4ac", "#f8eed8", "#fffaf0"], thresholds: [0.2, 0.68] }),
    wood: cel({ ramp: pixelRamp("#98603c"), thresholds: [0.22, 0.68] }),
    gold: cel({ ramp: pixelRamp("#f4bc40"), thresholds: [0.2, 0.66] }),
    lanternGold: cel({ color: "#ffd84d", emissive: "#ffbe26", emissiveIntensity: 0.85, ramp: ["#d48a20", "#ffd84d", "#fff6b0"] }),
    gateRed: cel({ ramp: pixelRamp("#e04038"), thresholds: [0.2, 0.66] }),
    doorTeal: cel({ ramp: pixelRamp("#268288"), thresholds: [0.2, 0.66] }),
    windowTeal: cel({ color: "#80e8ec", emissive: "#48ccd6", emissiveIntensity: 0.55, ramp: ["#2e9ca8", "#80e8ec", "#d2fbfc"] }),
    windowGlow: cel({ color: "#ffe58c", emissive: "#ffd252", emissiveIntensity: 0.9, ramp: ["#e8b552", "#ffe58c", "#fff8cf"] }),
    lampRed: cel({ color: "#ff3b30", emissive: "#ff3b30", emissiveIntensity: 1.5, ramp: ["#991c18", "#ff3b30", "#ffa89e"] }),
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0,
    tone_mapping: "none",
    ao: ambientOcclusion({ strength: 0.42, radius: 0.8, bias: 0.03, power: 1.25, contactShadows: 0.36, contactLength: 0.45 }),
    grade: colorGrade({
      contrast: 1.0,
      saturation: 1.05,
    }),
    // Clean pixel-art without background screen-door dither + bold crisp navy contours (#1c1632)!
    pixel_art: pixelArtPost({
      size: 5,
      supersample: 1,
      levels: 16,
      dither: 0,
      outline: 0.96,
      depthContour: 0.98,
      depthThreshold: 0.016,
      contourColor: "#1c1632",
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
      // Boat raised slightly & glides cleanly past opened gates!
      boatPos: track("boat", "position", [
        key(0, [-2.85, 0.36, 0.28]),
        key(2.6, [-2.55, 0.36, 0.28], "ease_in_out_cubic"),
        key(4.5, [0.45, 0.34, 0.28], "ease_in_out_cubic"),
        key(6, [1.85, 0.33, 0.28], "ease_out_cubic"),
      ]),
      paddleSpin: track("paddlePivot", "rotation", [
        key(0, [0, 0, 0]),
        key(6, [0, 0, -720]),
      ]),
      steam1Pos: track("steam1", "position", [
        key(0, [0.32, 2.38, -0.05]),
        key(1.5, [0.22, 2.56, -0.05], "ease_in_out_cubic"),
        key(3.0, [0.32, 2.38, -0.05], "ease_in_out_cubic"),
        key(4.5, [0.22, 2.58, -0.05], "ease_in_out_cubic"),
        key(6.0, [0.32, 2.38, -0.05], "ease_in_out_cubic"),
      ]),
      steam2Pos: track("steam2", "position", [
        key(0, [-0.05, 2.8, -0.08]),
        key(1.5, [-0.22, 3.04, -0.08], "ease_in_out_cubic"),
        key(3.0, [-0.05, 2.8, -0.08], "ease_in_out_cubic"),
        key(4.5, [-0.24, 3.06, -0.08], "ease_in_out_cubic"),
        key(6.0, [-0.05, 2.8, -0.08], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
