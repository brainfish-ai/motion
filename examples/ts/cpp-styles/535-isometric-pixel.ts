/**
 * 535 — Isometric Pixel Canal Lock
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Demonstrates Motion SDK's isometric pixel-art camera (`isometricPixelCam`),
 * hue-shifted 3-tone colour ramps (`pixelRamp` + `cel`), and pixel-art internal
 * near-side depth contours (`pixelArtPost`).
 */
import { pathToFileURL } from "node:url";
import {
  cel,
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

// --- Diorama base slab (brick retaining walls + upper green grass deck) ---
nodes.baseBrick = {
  mesh: mesh({ box: { size: [11.6, 1.35, 6.2] } }, { material: "brick" }),
  transform: { position: [0, -0.68, 0] },
};
nodes.baseTrim = {
  mesh: mesh({ box: { size: [11.8, 0.22, 6.4] } }, { material: "stoneDark" }),
  transform: { position: [0, -1.32, 0] },
};
// Left bank (front-left grass strip & garden beds)
nodes.bankFront = {
  mesh: mesh({ box: { size: [11.6, 0.48, 1.8] } }, { material: "grass" }),
  transform: { position: [0, 0.24, 2.2] },
};
// Right bank (upper terrace with cottage & trees)
nodes.bankBack = {
  mesh: mesh({ box: { size: [11.6, 0.62, 2.2] } }, { material: "grass" }),
  transform: { position: [0, 0.31, -2.0] },
};
// Stone canal quays lining the water channel
nodes.quayFront = {
  mesh: mesh({ box: { size: [11.6, 0.56, 0.35] } }, { material: "stone" }),
  transform: { position: [0, 0.26, 1.25] },
};
nodes.quayBack = {
  mesh: mesh({ box: { size: [11.6, 0.66, 0.38] } }, { material: "stone" }),
  transform: { position: [0, 0.31, -0.92] },
};

// --- Canal water & front-right lock waterfall spill ---
nodes.waterUpper = {
  mesh: mesh({ box: { size: [6.2, 0.44, 2.05] } }, { material: "water" }),
  transform: { position: [-2.7, 0.18, 0.16] },
};
nodes.waterLower = {
  mesh: mesh({ box: { size: [5.6, 0.34, 2.05] } }, { material: "water" }),
  transform: { position: [3.0, 0.08, 0.16] },
};
nodes.waterfall = {
  mesh: mesh({ box: { size: [0.32, 1.45, 2.0] } }, { material: "waterfall" }),
  transform: { position: [5.78, -0.62, 0.16] },
};
nodes.waterFoam = {
  mesh: mesh({ box: { size: [0.45, 0.16, 1.98] } }, { material: "foam" }),
  transform: { position: [5.68, 0.22, 0.16] },
};
// Ripples along lower canal
for (let i = 0; i < 4; i++) {
  nodes[`ripple${i}`] = {
    mesh: mesh({ box: { size: [0.9, 0.04, 0.12] } }, { material: "foam" }),
    transform: { position: [1.5 + i * 1.1, 0.27, -0.25 + (i % 2) * 0.72] },
  };
}

// --- Lock gates (pivot open at t = 2.0..3.2s) & signal lamps ---
nodes.lockPivotFront = { transform: { position: [0.3, 0.42, 1.12] } };
nodes.gateFront = {
  parent: "lockPivotFront",
  mesh: mesh({ box: { size: [0.22, 0.56, 1.05] } }, { material: "gateRed" }),
  transform: { position: [0, 0, -0.52] },
};
nodes.gateFrontStripe = {
  parent: "lockPivotFront",
  mesh: mesh({ box: { size: [0.25, 0.2, 0.42] } }, { material: "cream" }),
  transform: { position: [0, 0.08, -0.52] },
};

nodes.lockPivotBack = { transform: { position: [0.3, 0.42, -0.8] } };
nodes.gateBack = {
  parent: "lockPivotBack",
  mesh: mesh({ box: { size: [0.22, 0.56, 1.05] } }, { material: "gateRed" }),
  transform: { position: [0, 0, 0.52] },
};
nodes.gateBackStripe = {
  parent: "lockPivotBack",
  mesh: mesh({ box: { size: [0.25, 0.2, 0.42] } }, { material: "cream" }),
  transform: { position: [0, 0.08, 0.52] },
};

// Lock posts & signal lights
for (const [tag, z] of [["Front", 1.24], ["Back", -0.92]] as const) {
  nodes[`post${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.14, height: 1.05 } }, { material: "stoneDark" }),
    transform: { position: [0.32, 0.85, z] },
  };
  nodes[`lampRed${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.13 } }, { material: "lampRed" }),
    transform: { position: [0.32, 1.38, z] },
  };
  nodes[`lampGreen${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.13 } }, { material: "lampGreen" }),
    transform: { position: [0.32, 1.15, z] },
  };
}

// --- Canal tugboat (waits, then sails through opened lock) ---
nodes.boat = { transform: { position: [-2.8, 0.42, 0.16] } };
nodes.boatHull = {
  parent: "boat",
  mesh: mesh({ box: { size: [2.7, 0.52, 1.15] } }, { material: "hull" }),
  transform: { position: [0, 0.12, 0] },
};
nodes.boatBow = {
  parent: "boat",
  mesh: mesh({ cylinder: { radius: 0.58, height: 0.52 } }, { material: "hull" }),
  transform: { position: [1.28, 0.12, 0] },
};
nodes.boatStripe = {
  parent: "boat",
  mesh: mesh({ box: { size: [2.85, 0.14, 1.22] } }, { material: "gold" }),
  transform: { position: [0.05, 0.32, 0] },
};
nodes.boatDeck = {
  parent: "boat",
  mesh: mesh({ box: { size: [2.35, 0.12, 0.96] } }, { material: "wood" }),
  transform: { position: [0, 0.41, 0] },
};
nodes.boatCabin = {
  parent: "boat",
  mesh: mesh({ box: { size: [1.45, 0.72, 0.82] } }, { material: "cabin" }),
  transform: { position: [-0.2, 0.78, 0] },
};
nodes.boatRoof = {
  parent: "boat",
  mesh: mesh({ box: { size: [1.6, 0.14, 0.94] } }, { material: "roof" }),
  transform: { position: [-0.2, 1.18, 0] },
};
for (let w = 0; w < 3; w++) {
  nodes[`boatWin${w}`] = {
    parent: "boat",
    mesh: mesh({ box: { size: [0.26, 0.24, 0.88] } }, { material: "windowGlow" }),
    transform: { position: [-0.6 + w * 0.4, 0.86, 0] },
  };
}
nodes.boatFunnel = {
  parent: "boat",
  mesh: mesh({ cylinder: { radius: 0.18, height: 0.85 } }, { material: "stoneDark" }),
  transform: { position: [0.25, 1.5, 0] },
};
nodes.boatFunnelBand = {
  parent: "boat",
  mesh: mesh({ cylinder: { radius: 0.2, height: 0.18 } }, { material: "roof" }),
  transform: { position: [0.25, 1.72, 0] },
};
nodes.steam1 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.28 } }, { material: "cream" }),
  transform: { position: [0.1, 2.25, -0.05] },
};
nodes.steam2 = {
  parent: "boat",
  mesh: mesh({ sphere: { radius: 0.36 } }, { material: "cream" }),
  transform: { position: [-0.22, 2.68, -0.1] },
};
nodes.boatWake = {
  parent: "boat",
  mesh: mesh({ box: { size: [0.95, 0.08, 1.25] } }, { material: "foam" }),
  transform: { position: [-1.5, -0.08, 0] },
};

// --- Red-roofed lock-keeper cottage on upper-right bank ---
nodes.cottage = { transform: { position: [2.85, 0.62, -2.05] } };
nodes.cottageWall = {
  parent: "cottage",
  mesh: mesh({ box: { size: [2.5, 1.55, 1.85] } }, { material: "cream" }),
  transform: { position: [0, 0.78, 0] },
};
// Pitched gable roof built from two angled slabs + crisp red ridge cap
nodes.roofFront = {
  parent: "cottage",
  mesh: mesh({ box: { size: [2.88, 0.22, 1.56] } }, { material: "roof" }),
  transform: { position: [0, 1.96, 0.56], rotation: [38, 0, 0] },
};
nodes.roofBack = {
  parent: "cottage",
  mesh: mesh({ box: { size: [2.88, 0.22, 1.56] } }, { material: "roof" }),
  transform: { position: [0, 1.96, -0.56], rotation: [-38, 0, 0] },
};
nodes.roofRidge = {
  parent: "cottage",
  mesh: mesh({ box: { size: [2.9, 0.22, 0.26] } }, { material: "roof" }),
  transform: { position: [0, 2.42, 0] },
};
nodes.roofGableWall = {
  parent: "cottage",
  mesh: mesh({ box: { size: [2.46, 0.72, 1.05] } }, { material: "cream" }),
  transform: { position: [0, 1.82, 0] },
};
nodes.cottageChimney = {
  parent: "cottage",
  mesh: mesh({ box: { size: [0.42, 0.95, 0.42] } }, { material: "brick" }),
  transform: { position: [0.72, 2.38, -0.25] },
};
nodes.cottageDoor = {
  parent: "cottage",
  mesh: mesh({ box: { size: [0.48, 0.88, 0.1] } }, { material: "wood" }),
  transform: { position: [-0.45, 0.44, 0.94] },
};
nodes.cottageWin1 = {
  parent: "cottage",
  mesh: mesh({ box: { size: [0.46, 0.46, 0.1] } }, { material: "windowGlow" }),
  transform: { position: [0.48, 0.78, 0.94] },
};
nodes.cottageWin2 = {
  parent: "cottage",
  mesh: mesh({ box: { size: [0.1, 0.44, 0.44] } }, { material: "windowGlow" }),
  transform: { position: [1.26, 0.8, 0.0] },
};

// --- Lush pixel trees along the back bank & cottage corner ---
const treePositions: [number, number, number, number][] = [
  [-4.5, 0.62, -2.1, 1.05],
  [-2.9, 0.62, -2.25, 1.15],
  [-1.3, 0.62, -2.15, 0.95],
  [0.2, 0.62, -2.2, 0.9],
  [4.85, 0.62, -1.75, 1.05],
];
treePositions.forEach(([x, y, z, s], i) => {
  nodes[`trunk${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.17 * s, height: 0.85 * s } }, { material: "wood" }),
    transform: { position: [x, y + 0.42 * s, z] },
  };
  nodes[`crownA${i}`] = {
    mesh: mesh({ sphere: { radius: 0.74 * s } }, { material: i % 2 === 0 ? "foliage" : "foliageBright" }),
    transform: { position: [x, y + 1.2 * s, z] },
  };
  nodes[`crownB${i}`] = {
    mesh: mesh({ sphere: { radius: 0.54 * s } }, { material: "foliageBright" }),
    transform: { position: [x + 0.34 * s, y + 1.05 * s, z + 0.25 * s] },
  };
});

// --- Front bank white picket fence & flower boxes ---
for (let i = 0; i < 12; i++) {
  const x = -4.9 + i * 0.9;
  if (Math.abs(x - 0.3) < 0.75) continue;
  nodes[`fence${i}`] = {
    mesh: mesh({ box: { size: [0.14, 0.52, 0.12] } }, { material: "cream" }),
    transform: { position: [x, 0.72, 1.6] },
  };
  if (i % 2 === 0) {
    nodes[`flower${i}`] = {
      mesh: mesh({ box: { size: [0.68, 0.28, 0.42] } }, { material: i % 4 === 0 ? "gold" : "roof" }),
      transform: { position: [x + 0.2, 0.6, 2.38] },
    };
  }
}
nodes.fenceRailL = {
  mesh: mesh({ box: { size: [4.6, 0.1, 0.08] } }, { material: "cream" }),
  transform: { position: [-2.8, 0.8, 1.6] },
};
nodes.fenceRailR = {
  mesh: mesh({ box: { size: [4.3, 0.1, 0.08] } }, { material: "cream" }),
  transform: { position: [3.2, 0.8, 1.6] },
};

const scene = defineScene({
  environment: { background: { solid: "#f8dfc9" } },
  camera: isometricPixelCam({
    target: [0.1, 0.45, -0.15],
    height: 9.1,
    distance: 42,
    azimuth: 40,
    elevation: 31,
  }),
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.45,
    lights: {
      sun: {
        directional: {
          direction: [-0.55, -0.82, -0.45],
          color: "#fff5e4",
          intensity: 2.3,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.7, -0.3, 0.6],
          color: "#bcd7f5",
          intensity: 0.55,
        },
      },
    },
  },
  materials: {
    brick: cel({ ramp: pixelRamp("#a45b48"), thresholds: [0.22, 0.68] }),
    stone: cel({ ramp: pixelRamp("#d6cbb8"), thresholds: [0.22, 0.68] }),
    stoneDark: cel({ ramp: pixelRamp("#594946"), thresholds: [0.2, 0.66] }),
    grass: cel({ ramp: pixelRamp("#6db84b"), thresholds: [0.2, 0.66] }),
    foliage: cel({ ramp: pixelRamp("#4fa03f"), thresholds: [0.2, 0.65] }),
    foliageBright: cel({ ramp: pixelRamp("#7ac74a"), thresholds: [0.2, 0.65] }),
    water: cel({ ramp: pixelRamp("#47c6d8"), thresholds: [0.2, 0.72], specular_cutoff: 0.72, specular_strength: 0.45 }),
    waterfall: cel({ ramp: pixelRamp("#37aec4"), thresholds: [0.22, 0.7] }),
    foam: cel({ ramp: ["#d5f3f7", "#f2fbfc", "#ffffff"], thresholds: [0.25, 0.7] }),
    hull: cel({ ramp: pixelRamp("#b83e36"), thresholds: [0.2, 0.68] }),
    cabin: cel({ ramp: pixelRamp("#d96541"), thresholds: [0.2, 0.68] }),
    roof: cel({ ramp: pixelRamp("#e0533c"), thresholds: [0.2, 0.68] }),
    cream: cel({ ramp: pixelRamp("#f6ebd5"), thresholds: [0.2, 0.68] }),
    wood: cel({ ramp: pixelRamp("#8c5737"), thresholds: [0.22, 0.68] }),
    gold: cel({ ramp: pixelRamp("#f0b840"), thresholds: [0.2, 0.66] }),
    gateRed: cel({ ramp: pixelRamp("#d94038"), thresholds: [0.2, 0.66] }),
    windowGlow: cel({ color: "#ffe596", emissive: "#ffd566", emissiveIntensity: 0.9, ramp: ["#e8b552", "#ffe596", "#fff6cc"] }),
    lampRed: cel({ color: "#ff3b30", emissive: "#ff3b30", emissiveIntensity: 1.4, ramp: ["#991c18", "#ff3b30", "#ff9e96"] }),
    lampGreen: cel({ color: "#34d058", emissive: "#34d058", emissiveIntensity: 1.3, ramp: ["#18702e", "#34d058", "#9ef5b2"] }),
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0,
    tone_mapping: "none",
    pixel_art: pixelArtPost({
      size: 4,
      supersample: 1,
      depthContour: 1.0,
      depthThreshold: 0.012,
      contourColor: "#241616",
    }),
  },
  timeline: {
    duration: 6,
    tracks: {
      // Lock gates swing open smoothly from t = 1.9s to t = 3.1s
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
      // Boat waits in upper basin, glides down through open lock
      boatPos: track("boat", "position", [
        key(0, [-2.8, 0.42, 0.16]),
        key(2.5, [-2.6, 0.44, 0.16], "ease_in_out_cubic"),
        key(4.6, [1.85, 0.34, 0.16], "ease_in_out_cubic"),
        key(6, [2.75, 0.33, 0.16], "ease_out_cubic"),
      ]),
      // Gentle steam puff bob
      steam1Pos: track("steam1", "position", [
        key(0, [0.1, 2.2, -0.05]),
        key(1.5, [0.0, 2.42, -0.05], "ease_in_out_cubic"),
        key(3.0, [0.1, 2.2, -0.05], "ease_in_out_cubic"),
        key(4.5, [0.0, 2.45, -0.05], "ease_in_out_cubic"),
        key(6.0, [0.1, 2.2, -0.05], "ease_in_out_cubic"),
      ]),
      steam2Pos: track("steam2", "position", [
        key(0, [-0.25, 2.65, -0.1]),
        key(1.5, [-0.42, 2.9, -0.1], "ease_in_out_cubic"),
        key(3.0, [-0.25, 2.65, -0.1], "ease_in_out_cubic"),
        key(4.5, [-0.44, 2.92, -0.1], "ease_in_out_cubic"),
        key(6.0, [-0.25, 2.65, -0.1], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
