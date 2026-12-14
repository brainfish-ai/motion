/**
 * 526 — Engineering Blueprint Flywheel & Reciprocating Linkage
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */
import { pathToFileURL } from "node:url";
import { blueprintMaterial, colorGrade, defineScene, inkLines, key, mesh, track, type Instance, type Node } from "@motion-sdk/scene";
import { blueprintGridPost } from "@motion-sdk/shader";

const nodes: Record<string, Node> = {};

// --- Slider-crank geometry constants (shifted right & tightened footprint to match reference!) ---
const WHEEL_X = -1.95;
const WHEEL_Y = -0.08;
const CRANK_R = 1.48;
const ROD_L = 4.18;

// --- Mechanically Detailed 6-Spoke Flywheel (concentric rings, tapered spokes, drilled holes, bolt circle!) ---
nodes.flywheel = { transform: { position: [WHEEL_X, WHEEL_Y, 0] } };
nodes.rimOuter = {
  parent: "flywheel",
  mesh: mesh({ torus: { radius: 2.12, tube: 0.14 } }, { material: "bpMain" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.rimMid = {
  parent: "flywheel",
  mesh: mesh({ torus: { radius: 1.94, tube: 0.06 } }, { material: "bpFine" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.rimInner = {
  parent: "flywheel",
  mesh: mesh({ torus: { radius: 1.76, tube: 0.055 } }, { material: "bpFine" }),
  transform: { rotation: [90, 0, 0] },
};
// Stepped concentric hub & bolt circle
nodes.hubOuter = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.52, height: 0.42, segments: 24 } }, { material: "bpMain" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.hubStep = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.34, height: 0.62, segments: 24 } }, { material: "bpFine" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.axle = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.16, height: 0.88, segments: 18 } }, { material: "bpMain" }),
  transform: { rotation: [90, 0, 0] },
};
const hubBolts: Instance[] = [];
const spokeDrills: Instance[] = [];
for (let i = 0; i < 6; i++) {
  const deg = i * 60;
  const rad = (deg * Math.PI) / 180;
  // Tapered trapezoidal spoke (flared root + narrower outer neck!)
  nodes[`spokeRoot_${i}`] = {
    parent: "flywheel",
    mesh: mesh({ box: { size: [0.3, 0.72, 0.2] } }, { material: "bpMain" }),
    transform: {
      position: [Math.sin(rad) * 0.82, Math.cos(rad) * 0.82, 0],
      rotation: [0, 0, -deg],
    },
  };
  nodes[`spokeTip_${i}`] = {
    parent: "flywheel",
    mesh: mesh({ box: { size: [0.16, 0.76, 0.16] } }, { material: "bpFine" }),
    transform: {
      position: [Math.sin(rad) * 1.4, Math.cos(rad) * 1.4, 0],
      rotation: [0, 0, -deg],
    },
  };
  hubBolts.push({ position: [Math.cos(rad) * 0.42, Math.sin(rad) * 0.42, 0.24], rotation: [90, 0, 0], scale: [0.055, 0.14, 0.055] });
  spokeDrills.push({ position: [Math.sin(rad) * 1.56, Math.cos(rad) * 1.56, 0.06], rotation: [90, 0, 0], scale: [0.075, 0.2, 0.075] });
}
nodes.hubBolts = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 10 } }, { material: "bpFine", instances: { list: hubBolts } }),
};
nodes.spokeDrills = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 10 } }, { material: "bpFine", instances: { list: spokeDrills } }),
};

// Stacked eccentric crankpin bearing rings (larger ~35px outer collar + inner race!)
nodes.crankOuter = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.42, height: 0.36, segments: 20 } }, { material: "bpMain" }),
  transform: { position: [CRANK_R, 0, 0.14], rotation: [90, 0, 0] },
};
nodes.crankInner = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.24, height: 0.58, segments: 18 } }, { material: "bpFine" }),
  transform: { position: [CRANK_R, 0, 0.22], rotation: [90, 0, 0] },
};

// --- Twin Horizontal Guide Rails, Bolted Flanges & Chamfered Right Terminal Housing ---
for (const [tag, y] of [
  ["Top", 0.94],
  ["Bot", -0.94],
] as const) {
  nodes[`rail${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.1, height: 4.85, segments: 16 } }, { material: "bpFine" }),
    transform: { position: [2.72, WHEEL_Y + y, -0.14], rotation: [0, 0, 90] },
  };
  nodes[`mountL${tag}`] = {
    mesh: mesh({ box: { size: [0.42, 0.42, 0.48] } }, { material: "bpMain" }),
    transform: { position: [0.36, WHEEL_Y + y, -0.14] },
  };
  nodes[`mountR${tag}`] = {
    mesh: mesh({ box: { size: [0.44, 0.44, 0.5] } }, { material: "bpMain" }),
    transform: { position: [5.08, WHEEL_Y + y, -0.14] },
  };
}
// Chamfered terminal housing with central bore & threaded projecting shaft!
nodes.endPlate = {
  mesh: mesh({ box: { size: [0.54, 2.36, 0.56] } }, { material: "bpMain" }),
  transform: { position: [5.36, WHEEL_Y, -0.14] },
};
nodes.endBoss = {
  mesh: mesh({ cylinder: { radius: 0.36, height: 0.46, segments: 16 } }, { material: "bpFine" }),
  transform: { position: [5.68, WHEEL_Y, -0.14], rotation: [0, 0, 90] },
};
nodes.pistonShaft = {
  mesh: mesh({ cylinder: { radius: 0.18, height: 0.85, segments: 16 } }, { material: "bpMain" }),
  transform: { position: [6.08, WHEEL_Y, -0.14], rotation: [0, 0, 90] },
};
for (let th = 0; th < 4; th++) {
  nodes[`thread_${th}`] = {
    mesh: mesh({ torus: { radius: 0.19, tube: 0.025 } }, { material: "bpFine" }),
    transform: { position: [5.95 + th * 0.12, WHEEL_Y, -0.14], rotation: [0, 90, 0] },
  };
}

// --- Articulated Sliding Crosshead (Dual Rail Bearings + Central Articulated Joint — NOT one flat slab!) ---
nodes.carriage = { transform: { position: [WHEEL_X + CRANK_R + ROD_L, WHEEL_Y, 0] } };
for (const [tag, y] of [
  ["Top", 0.94],
  ["Bot", -0.94],
] as const) {
  nodes[`bearing_${tag}`] = {
    parent: "carriage",
    mesh: mesh({ cylinder: { radius: 0.24, height: 0.82, segments: 16 } }, { material: "bpMain" }),
    transform: { position: [0, y, -0.14], rotation: [0, 0, 90] },
  };
}
nodes.carriageBridge = {
  parent: "carriage",
  mesh: mesh({ box: { size: [0.56, 1.56, 0.34] } }, { material: "bpFine" }),
  transform: { position: [0, 0, -0.1] },
};
nodes.carriageHub = {
  parent: "carriage",
  mesh: mesh({ cylinder: { radius: 0.38, height: 0.44, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [0, 0, 0.14], rotation: [90, 0, 0] },
};
nodes.carriagePin = {
  parent: "carriage",
  mesh: mesh({ cylinder: { radius: 0.22, height: 0.64, segments: 16 } }, { material: "bpFine" }),
  transform: { position: [0, 0, 0.2], rotation: [90, 0, 0] },
};

// --- Hollow Profiled Connecting Rod (Twin Outer Rails + Reinforced Bearing Collars!) ---
nodes.rod = { transform: { position: [0, WHEEL_Y, 0.32] } };
nodes.rodRailTop = {
  parent: "rod",
  mesh: mesh({ box: { size: [ROD_L - 0.56, 0.09, 0.18] } }, { material: "bpMain" }),
  transform: { position: [0, 0.13, 0] },
};
nodes.rodRailBot = {
  parent: "rod",
  mesh: mesh({ box: { size: [ROD_L - 0.56, 0.09, 0.18] } }, { material: "bpMain" }),
  transform: { position: [0, -0.13, 0] },
};
nodes.rodCollarA = {
  parent: "rod",
  mesh: mesh({ cylinder: { radius: 0.36, height: 0.28, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [-ROD_L / 2, 0, 0], rotation: [90, 0, 0] },
};
nodes.rodCollarB = {
  parent: "rod",
  mesh: mesh({ cylinder: { radius: 0.32, height: 0.28, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [ROD_L / 2, 0, 0], rotation: [90, 0, 0] },
};

// --- Fine Drafting Dimension Lines, Centrelines, Wheel Crosshairs & Graduated Ruler Ticks ---
const dimInsts: Instance[] = [];
function pushDim(x: number, y: number, w: number, h: number) {
  dimInsts.push({ position: [x, y, -0.6], scale: [w, h, 0.015] });
}
// Wheel crosshairs & mechanism horizontal centreline
pushDim(WHEEL_X, WHEEL_Y, 5.2, 0.012);
pushDim(WHEEL_X, WHEEL_Y, 0.012, 5.2);
pushDim(2.6, WHEEL_Y, 7.6, 0.012);

// Left vertical 416 dimension + fine extension lines
pushDim(-4.72, WHEEL_Y, 0.016, 4.35);
pushDim(-3.35, WHEEL_Y + 2.18, 2.75, 0.014);
pushDim(-3.35, WHEEL_Y - 2.18, 2.75, 0.014);
// Bottom horizontal 400 dimension
pushDim(2.72, WHEEL_Y - 2.18, 4.8, 0.016);
pushDim(0.32, WHEEL_Y - 1.56, 0.014, 1.25);
pushDim(5.12, WHEEL_Y - 1.56, 0.014, 1.25);
// Top horizontal 260 dimension + 41 graduated ruler ticks underneath!
pushDim(2.45, WHEEL_Y + 1.98, 3.6, 0.016);
pushDim(0.65, WHEEL_Y + 1.52, 0.014, 0.94);
pushDim(4.25, WHEEL_Y + 1.52, 0.014, 0.94);
for (let tk = 0; tk <= 40; tk++) {
  const tx = 0.65 + (tk / 40) * 3.6;
  const th = tk % 5 === 0 ? 0.16 : 0.085;
  pushDim(tx, WHEEL_Y + 1.98 - th * 0.5, 0.012, th);
}
// Right vertical 160 dimension
pushDim(6.62, WHEEL_Y, 0.016, 1.92);
pushDim(6.15, WHEEL_Y + 0.96, 0.95, 0.014);
pushDim(6.15, WHEEL_Y - 0.96, 0.95, 0.014);

nodes.dimLines = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "dimLine", instances: { list: dimInsts } }),
};

nodes.lbl416 = {
  text: { content: "416", size: 0.25, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [-5.0, WHEEL_Y, -0.55], rotation: [0, 0, 90] },
};
nodes.lbl400 = {
  text: { content: "400", size: 0.25, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [2.72, WHEEL_Y - 2.46, -0.55] },
};
nodes.lbl260 = {
  text: { content: "260", size: 0.25, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [2.45, WHEEL_Y + 2.24, -0.55] },
};
nodes.lbl160 = {
  text: { content: "160", size: 0.25, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [6.88, WHEEL_Y, -0.55], rotation: [0, 0, 90] },
};

// --- Exact Slider-Crank Kinematics Matching Reference Clock Phases! ---
// 1.5s: ~6:30 (255°) | 3.0s: ~2:00 (30°) | 4.5s: ~7:30 (225° = -135°) | 2 full CW revs (-720°) seamless loop!
const phaseAnchors: Array<[number, number]> = [
  [0.0, 450],
  [1.5, 255],
  [3.0, 30],
  [4.5, -135],
  [6.0, -270],
];
function sampleDeg(t: number): number {
  for (let s = 0; s < phaseAnchors.length - 1; s++) {
    const [t0, d0] = phaseAnchors[s];
    const [t1, d1] = phaseAnchors[s + 1];
    if (t >= t0 && t <= t1) {
      const u = (t - t0) / (t1 - t0);
      return d0 + (d1 - d0) * u;
    }
  }
  return -270;
}

const wheelKeys = [];
const carriageKeys = [];
const rodPosKeys = [];
const rodRotKeys = [];
const STEPS = 48;
for (let i = 0; i <= STEPS; i++) {
  const t = (i / STEPS) * 6;
  const deg = sampleDeg(t);
  const rad = (deg * Math.PI) / 180;
  const px = WHEEL_X + CRANK_R * Math.cos(rad);
  const py = CRANK_R * Math.sin(rad);
  const dx = Math.sqrt(Math.max(ROD_L * ROD_L - py * py, 0.01));
  const cx = px + dx;
  const rodAngle = (Math.atan2(-py, dx) * 180) / Math.PI;
  wheelKeys.push(key(t, [0, 0, deg], "linear"));
  carriageKeys.push(key(t, [cx, WHEEL_Y, 0], "linear"));
  rodPosKeys.push(key(t, [(px + cx) * 0.5, WHEEL_Y + py * 0.5, 0.32], "linear"));
  rodRotKeys.push(key(t, [0, 0, rodAngle], "linear"));
}

const scene = defineScene({
  environment: { background: { solid: "#0d468d" } },
  camera: {
    projection: "orthographic",
    ortho_height: 7.4,
    // Subtle oblique camera tilt exposing upper & side mechanical faces!
    position: [0.85, 0.62, 16],
    target: [0.95, -0.08, 0],
    near: 0.5,
    far: 50,
  },
  lighting: { rig: "studio_soft", rig_intensity: 0.15 },
  materials: {
    // Deep cobalt-blue unfilled interiors with restrained icy cyan-white edges!
    bpMain: blueprintMaterial({
      mode: "edges",
      color: "#c0e4f8",
      fill: "#0d468d",
      back_color: "#4a86c6",
      width: 0.9,
      glow: 0.16,
      dash: [6, 5],
    }),
    bpFine: blueprintMaterial({
      mode: "edges",
      color: "#9accef",
      fill: "#0d468d",
      back_color: "#3d78b8",
      width: 0.74,
      glow: 0.12,
      dash: [5, 5],
    }),
    dimLine: { color: "#8ac4eb", unlit: true },
  },
  nodes,
  post: {
    bloom: 0.01,
    vignette: 0.06,
    exposure: 1.0,
    tone_mapping: "none",
    grade: colorGrade({
      contrast: 1.02,
      saturation: 1.0,
    }),
    stylise: inkLines({
      mode: "depth_normal",
      color: "#b8e0f6",
      creaseColor: "#5c9cd4",
      width: 0.78,
      depthThreshold: 0.018,
      normalThreshold: 0.28,
      crease: 0.55,
      objectId: true,
    }),
    passes: [
      blueprintGridPost({
        minorPx: 14,
        majorStride: 4,
        gridOpacity: 0.022,
        marginPx: 0,
      }),
    ],
  },
  timeline: {
    duration: 6,
    tracks: {
      wheelSpin: track("flywheel", "rotation", wheelKeys),
      carriageSlide: track("carriage", "position", carriageKeys),
      rodMove: track("rod", "position", rodPosKeys),
      rodTurn: track("rod", "rotation", rodRotKeys),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
