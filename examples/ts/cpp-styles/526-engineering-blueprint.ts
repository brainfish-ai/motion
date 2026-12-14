/**
 * 526 — Engineering Blueprint Flywheel & Reciprocating Linkage
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Demonstrates Motion SDK's engineering blueprint material (`blueprintMaterial`:
 * crisp white surface lines + dashed ice-blue occluded back lines on cobalt blue)
 * paired with the zero-wasm `blueprintGridPost()` sheet overlay and exact
 * slider-crank kinematics.
 */
import { pathToFileURL } from "node:url";
import { blueprintMaterial, colorGrade, defineScene, inkLines, key, mesh, track, type Node } from "@motion-sdk/scene";
import { blueprintGridPost } from "@motion-sdk/shader";

const nodes: Record<string, Node> = {};

// --- Slider-crank geometry constants ---
const WHEEL_X = -2.85;
const CRANK_R = 1.28;
const ROD_L = 4.65;

// --- Spoked flywheel (left) ---
nodes.flywheel = { transform: { position: [WHEEL_X, 0, 0] } };
nodes.rimOuter = {
  parent: "flywheel",
  mesh: mesh({ torus: { radius: 2.08, tube: 0.2 } }, { material: "bpMain" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.rimInner = {
  parent: "flywheel",
  mesh: mesh({ torus: { radius: 1.82, tube: 0.08 } }, { material: "bpFine" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.hub = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.44, height: 0.56, segments: 24 } }, { material: "bpMain" }),
  transform: { rotation: [90, 0, 0] },
};
nodes.axle = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.18, height: 0.9, segments: 16 } }, { material: "bpFine" }),
  transform: { rotation: [90, 0, 0] },
};
for (let i = 0; i < 6; i++) {
  const deg = i * 60;
  nodes[`spoke${i}`] = {
    parent: "flywheel",
    mesh: mesh({ box: { size: [0.18, 1.56, 0.2] } }, { material: "bpMain" }),
    transform: {
      position: [Math.sin((deg * Math.PI) / 180) * 1.05, Math.cos((deg * Math.PI) / 180) * 1.05, 0],
      rotation: [0, 0, -deg],
    },
  };
}
// Crank pin & boss mounted on spoke 0
nodes.crankBoss = {
  parent: "flywheel",
  mesh: mesh({ cylinder: { radius: 0.28, height: 0.52, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [CRANK_R, 0, 0.16], rotation: [90, 0, 0] },
};

// --- Twin horizontal guide rails & bolted stanchions (right) ---
for (const [tag, y] of [["Top", 0.92], ["Bot", -0.92]] as const) {
  nodes[`rail${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.11, height: 5.5, segments: 16 } }, { material: "bpFine" }),
    transform: { position: [2.45, y, -0.15], rotation: [0, 0, 90] },
  };
  nodes[`mountL${tag}`] = {
    mesh: mesh({ box: { size: [0.46, 0.44, 0.52] } }, { material: "bpMain" }),
    transform: { position: [-0.28, y, -0.15] },
  };
  nodes[`mountR${tag}`] = {
    mesh: mesh({ box: { size: [0.46, 0.44, 0.52] } }, { material: "bpMain" }),
    transform: { position: [5.15, y, -0.15] },
  };
}
// Right end-stop yoke frame
nodes.endPlate = {
  mesh: mesh({ box: { size: [0.42, 2.38, 0.58] } }, { material: "bpMain" }),
  transform: { position: [5.38, 0, -0.15] },
};
nodes.pistonStub = {
  mesh: mesh({ cylinder: { radius: 0.22, height: 0.72, segments: 16 } }, { material: "bpFine" }),
  transform: { position: [5.8, 0, -0.15], rotation: [0, 0, 90] },
};

// --- Reciprocating crosshead carriage ---
nodes.carriage = { transform: { position: [WHEEL_X + CRANK_R + ROD_L, 0, 0] } };
nodes.carriageBody = {
  parent: "carriage",
  mesh: mesh({ box: { size: [0.85, 2.18, 0.56] } }, { material: "bpMain" }),
  transform: { position: [0, 0, -0.12] },
};
nodes.carriagePin = {
  parent: "carriage",
  mesh: mesh({ cylinder: { radius: 0.26, height: 0.62, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [0, 0, 0.16], rotation: [90, 0, 0] },
};

// --- Connecting rod (exact kinematics sampled at 25 keyframes over 6s) ---
nodes.rod = { transform: { position: [0, 0, 0.3] } };
nodes.rodBeam = {
  parent: "rod",
  mesh: mesh({ box: { size: [ROD_L, 0.24, 0.2] } }, { material: "bpMain" }),
};
nodes.rodFlangeTop = {
  parent: "rod",
  mesh: mesh({ box: { size: [ROD_L - 0.5, 0.06, 0.28] } }, { material: "bpFine" }),
  transform: { position: [0, 0.14, 0] },
};
nodes.rodFlangeBot = {
  parent: "rod",
  mesh: mesh({ box: { size: [ROD_L - 0.5, 0.06, 0.28] } }, { material: "bpFine" }),
  transform: { position: [0, -0.14, 0] },
};
nodes.rodEndA = {
  parent: "rod",
  mesh: mesh({ cylinder: { radius: 0.32, height: 0.3, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [-ROD_L / 2, 0, 0], rotation: [90, 0, 0] },
};
nodes.rodEndB = {
  parent: "rod",
  mesh: mesh({ cylinder: { radius: 0.3, height: 0.3, segments: 18 } }, { material: "bpMain" }),
  transform: { position: [ROD_L / 2, 0, 0], rotation: [90, 0, 0] },
};

// --- Technical dimension lines & callout numerals (`416`, `260`, `400`, `160`) ---
function addDimLine(id: string, x: number, y: number, w: number, h: number) {
  nodes[id] = {
    mesh: mesh({ box: { size: [w, h, 0.02] } }, { material: "dimLine" }),
    transform: { position: [x, y, -0.6] },
  };
}
// Left vertical 416 dimension
addDimLine("dim416V", -5.45, 0, 0.015, 4.3);
addDimLine("dim416T", -4.15, 2.15, 2.7, 0.015);
addDimLine("dim416B", -4.15, -2.15, 2.7, 0.015);
// Bottom horizontal 400 dimension
addDimLine("dim400H", 2.45, -2.15, 5.4, 0.015);
addDimLine("dim400L", -0.25, -1.55, 0.015, 1.3);
addDimLine("dim400R", 5.15, -1.55, 0.015, 1.3);
// Top horizontal 260 dimension
addDimLine("dim260H", 1.95, 1.95, 3.6, 0.015);
addDimLine("dim260L", 0.15, 1.48, 0.015, 1.0);
addDimLine("dim260R", 3.75, 1.48, 0.015, 1.0);
// Right vertical 160 dimension
addDimLine("dim160V", 6.25, 0, 0.015, 1.9);
addDimLine("dim160T", 5.8, 0.95, 0.95, 0.015);
addDimLine("dim160B", 5.8, -0.95, 0.95, 0.015);

nodes.lbl416 = {
  text: { content: "416", size: 0.28, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [-5.72, 0.0, -0.55], rotation: [0, 0, 90] },
};
nodes.lbl400 = {
  text: { content: "400", size: 0.28, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [2.45, -2.42, -0.55] },
};
nodes.lbl260 = {
  text: { content: "260", size: 0.28, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [1.95, 2.22, -0.55] },
};
nodes.lbl160 = {
  text: { content: "160", size: 0.28, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [6.52, 0.0, -0.55], rotation: [0, 0, 90] },
};

// Build exact slider-crank keyframes (25 steps across 6s for smooth circular motion)
const wheelKeys = [];
const carriageKeys = [];
const rodPosKeys = [];
const rodRotKeys = [];
const STEPS = 24;
for (let i = 0; i <= STEPS; i++) {
  const t = (i / STEPS) * 6;
  const deg = (i / STEPS) * 360 + 215;
  const rad = (deg * Math.PI) / 180;
  const px = WHEEL_X + CRANK_R * Math.cos(rad);
  const py = CRANK_R * Math.sin(rad);
  const dx = Math.sqrt(Math.max(ROD_L * ROD_L - py * py, 0.01));
  const cx = px + dx;
  const rodAngle = (Math.atan2(-py, dx) * 180) / Math.PI;
  wheelKeys.push(key(t, [0, 0, deg], "linear"));
  carriageKeys.push(key(t, [cx, 0, 0], "linear"));
  rodPosKeys.push(key(t, [(px + cx) * 0.5, py * 0.5, 0.3], "linear"));
  rodRotKeys.push(key(t, [0, 0, rodAngle], "linear"));
}

const scene = defineScene({
  environment: { background: { solid: "#134d92" } },
  camera: {
    projection: "orthographic",
    ortho_height: 7.4,
    position: [0.65, -0.05, 16],
    target: [0.65, -0.05, 0],
    near: 0.5,
    far: 50,
  },
  lighting: { rig: "studio_soft", rig_intensity: 0.25 },
  materials: {
    bpMain: blueprintMaterial({
      mode: "edges",
      color: "#eef6ff",
      fill: "#134d92",
      back_color: "#7eb8f0",
      width: 1.25,
      glow: 0.55,
      dash: [7, 5],
    }),
    bpFine: blueprintMaterial({
      mode: "edges",
      color: "#d8ecff",
      fill: "#134d92",
      back_color: "#6ca8ee",
      width: 1.0,
      glow: 0.45,
      dash: [6, 5],
    }),
    dimLine: { color: "#9ecbf8", unlit: true },
  },
  nodes,
  post: {
    bloom: 0.03,
    vignette: 0.0,
    exposure: 1.04,
    tone_mapping: "none",
    grade: colorGrade({
      contrast: 1.0,
      saturation: 1.0,
    }),
    stylise: inkLines({
      mode: "depth_normal",
      color: "#f2f8ff",
      creaseColor: "#a8d2f8",
      width: 1.15,
      depthThreshold: 0.02,
      normalThreshold: 0.3,
      crease: 0.68,
      objectId: true,
    }),
    passes: [
      blueprintGridPost({
        minorPx: 24,
        majorStride: 4,
        gridOpacity: 0.07,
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
