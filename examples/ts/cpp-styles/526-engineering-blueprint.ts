/**
 * 526 — Engineering Blueprint Flywheel & Reciprocating Linkage
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */
import { pathToFileURL } from "node:url";
import { blueprintMaterial, colorGrade, defineScene, inkLines, key, mesh, track, type Instance, type Node } from "@motion-sdk/scene";
import { blueprintGridPost } from "@motion-sdk/shader";

const MODEL = "/showcase/cpp-styles/526.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

const nodes: Record<string, Node> = {};

// Root assembly with subtle +1.5° rising-right guide rail slope matching LEFT!
nodes.assembly = { transform: { position: [0, 0, 0], rotation: [0, 0, 1.5] } };

// Restored wheel diameter (~178px) & slider registration (+15px right) matching LEFT!
const WHEEL_X = -1.78;
const WHEEL_Y = -0.08;
const CRANK_R = 1.5;
const ROD_L = 4.54;

// --- Cast 6-Spoke Flared Flywheel + Hex Hub Nut + Stacked Eccentric Crankpin Collar (526.glb!) ---
nodes.flywheel = { parent: "assembly", transform: { position: [WHEEL_X, WHEEL_Y, 0] } };
nodes.flywheelCast = {
  parent: "flywheel",
  mesh: mesh(part("flywheel_cast"), { material: "bpMain" }),
  transform: { position: [0, 0, 0], scale: [1.06, 1.06, 1.0] },
};
nodes.hubHexNut = {
  parent: "flywheel",
  mesh: mesh(part("hub_hex_nut"), { material: "bpMain" }),
  transform: { position: [0, 0, 0.24] },
};
nodes.crankCollar = {
  parent: "flywheel",
  mesh: mesh(part("crank_collar"), { material: "bpMain" }),
  transform: { position: [CRANK_R, 0, 0.16] },
};

// --- Twin Horizontal Guide Rails, Bolted Flanges & Compact Terminal Bracket ---
for (const [tag, y] of [
  ["Top", 0.92],
  ["Bot", -0.92],
] as const) {
  nodes[`rail${tag}`] = {
    parent: "assembly",
    mesh: mesh({ cylinder: { radius: 0.095, height: 4.35, segments: 16 } }, { material: "bpFine" }),
    transform: { position: [2.62, WHEEL_Y + y, -0.14], rotation: [0, 0, 90] },
  };
  nodes[`mountL${tag}`] = {
    parent: "assembly",
    mesh: mesh({ box: { size: [0.36, 0.36, 0.44] } }, { material: "bpMain" }),
    transform: { position: [0.52, WHEEL_Y + y, -0.14] },
  };
  nodes[`mountR${tag}`] = {
    parent: "assembly",
    mesh: mesh({ box: { size: [0.38, 0.38, 0.46] } }, { material: "bpMain" }),
    transform: { position: [4.72, WHEEL_Y + y, -0.14] },
  };
}
nodes.endPlate = {
  parent: "assembly",
  mesh: mesh({ box: { size: [0.44, 2.24, 0.5] } }, { material: "bpMain" }),
  transform: { position: [4.96, WHEEL_Y, -0.14] },
};
nodes.endBoss = {
  parent: "assembly",
  mesh: mesh({ cylinder: { radius: 0.32, height: 0.4, segments: 16 } }, { material: "bpFine" }),
  transform: { position: [5.24, WHEEL_Y, -0.14], rotation: [0, 0, 90] },
};
nodes.pistonShaft = {
  parent: "assembly",
  mesh: mesh({ cylinder: { radius: 0.16, height: 0.72, segments: 16 } }, { material: "bpMain" }),
  transform: { position: [5.56, WHEEL_Y, -0.14], rotation: [0, 0, 90] },
};
for (let th = 0; th < 4; th++) {
  nodes[`thread_${th}`] = {
    parent: "assembly",
    mesh: mesh({ torus: { radius: 0.17, tube: 0.022 } }, { material: "bpFine" }),
    transform: { position: [5.46 + th * 0.11, WHEEL_Y, -0.14], rotation: [0, 90, 0] },
  };
}

// --- Cast Articulated Crosshead (526.glb — rounded cylindrical bearing collars!) ---
nodes.carriage = { parent: "assembly", transform: { position: [WHEEL_X + CRANK_R + ROD_L, WHEEL_Y, 0] } };
nodes.crossheadMesh = {
  parent: "carriage",
  mesh: mesh(part("crosshead_cast"), { material: "bpMain" }),
  transform: { position: [0, 0, 0] },
};
nodes.carriagePin = {
  parent: "carriage",
  mesh: mesh({ cylinder: { radius: 0.22, height: 0.6, segments: 16 } }, { material: "bpFine" }),
  transform: { position: [0, 0, 0.18], rotation: [90, 0, 0] },
};

// --- Forged Tapered Connecting Rod with Eye Bearings (526.glb!) ---
nodes.rod = { parent: "assembly", transform: { position: [0, WHEEL_Y, 0.3] } };
nodes.conrodMesh = {
  parent: "rod",
  mesh: mesh(part("conrod_cast"), { material: "bpMain" }),
  transform: { position: [0, 0, 0], scale: [ROD_L / 4.18, 1.0, 1.0] },
};

// --- Restrained Fine Drafting Dimension Lines, Centrelines & Ruler Ticks ---
const dimInsts: Instance[] = [];
function pushDim(x: number, y: number, w: number, h: number) {
  dimInsts.push({ position: [x, y, -0.6], scale: [w, h, 0.012] });
}
pushDim(WHEEL_X, WHEEL_Y, 4.9, 0.009);
pushDim(WHEEL_X, WHEEL_Y, 0.009, 4.9);
pushDim(2.4, WHEEL_Y, 7.0, 0.009);
// Left vertical 416
pushDim(-4.52, WHEEL_Y, 0.012, 4.4);
pushDim(-3.72, WHEEL_Y + 2.2, 1.6, 0.01);
pushDim(-3.72, WHEEL_Y - 2.2, 1.6, 0.01);
// Bottom horizontal 400
pushDim(2.62, WHEEL_Y - 2.08, 4.2, 0.012);
pushDim(0.52, WHEEL_Y - 1.56, 0.01, 1.05);
pushDim(4.72, WHEEL_Y - 1.56, 0.01, 1.05);
// Top horizontal 260 + ruler ticks
pushDim(2.42, WHEEL_Y + 1.88, 3.2, 0.012);
pushDim(0.82, WHEEL_Y + 1.48, 0.01, 0.8);
pushDim(4.02, WHEEL_Y + 1.48, 0.01, 0.8);
for (let tk = 0; tk <= 36; tk++) {
  const tx = 0.82 + (tk / 36) * 3.2;
  const th = tk % 6 === 0 ? 0.14 : 0.07;
  pushDim(tx, WHEEL_Y + 1.88 - th * 0.5, 0.009, th);
}
// Right vertical 160
pushDim(6.05, WHEEL_Y, 0.012, 1.85);
pushDim(5.72, WHEEL_Y + 0.92, 0.68, 0.01);
pushDim(5.72, WHEEL_Y - 0.92, 0.68, 0.01);

nodes.dimLines = {
  parent: "assembly",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "dimLine", instances: { list: dimInsts } }),
};

nodes.lbl416 = {
  parent: "assembly",
  text: { content: "416", size: 0.21, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [-4.78, WHEEL_Y, -0.55], rotation: [0, 0, 90] },
};
nodes.lbl400 = {
  parent: "assembly",
  text: { content: "400", size: 0.21, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [2.62, WHEEL_Y - 2.34, -0.55] },
};
nodes.lbl260 = {
  parent: "assembly",
  text: { content: "260", size: 0.21, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [2.42, WHEEL_Y + 2.1, -0.55] },
};
nodes.lbl160 = {
  parent: "assembly",
  text: { content: "160", size: 0.21, material: "dimLine", font: "jetbrains_mono" },
  transform: { position: [6.28, WHEEL_Y, -0.55], rotation: [0, 0, 90] },
};

// Synchronised spoke & crank phase matching LEFT's vertical spoke pair at 4.5s!
const phaseAnchors: Array<[number, number]> = [
  [0.0, 465],
  [1.5, 255],
  [3.0, 30],
  [4.5, -120],
  [6.0, -255],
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
  return -255;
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
  rodPosKeys.push(key(t, [(px + cx) * 0.5, WHEEL_Y + py * 0.5, 0.3], "linear"));
  rodRotKeys.push(key(t, [0, 0, rodAngle], "linear"));
}

const scene = defineScene({
  environment: { background: { solid: "#104888" } },
  camera: {
    projection: "orthographic",
    ortho_height: 7.3,
    position: [0.65, 0.85, 16],
    target: [0.75, -0.08, 0],
    near: 0.5,
    far: 50,
  },
  lighting: { rig: "studio_soft", rig_intensity: 0.1 },
  materials: {
    // Rich cobalt blueprint substrate (#104888) preserved through component interiors, crisp icy-white (#E0F4FF) lines!
    bpMain: blueprintMaterial({
      mode: "edges",
      color: "#e0f4ff",
      fill: "#104888",
      back_color: "#2c68a8",
      width: 0.9,
      glow: 0.14,
      dash: [6, 5],
    }),
    bpFine: blueprintMaterial({
      mode: "edges",
      color: "#b0dcf6",
      fill: "#104888",
      back_color: "#26609e",
      width: 0.7,
      glow: 0.1,
      dash: [5, 5],
    }),
    dimLine: { color: "#8ac4eb", unlit: true },
  },
  nodes,
  post: {
    bloom: 0.01,
    vignette: 0.04,
    exposure: 1.0,
    tone_mapping: "none",
    grade: colorGrade({
      contrast: 1.02,
      saturation: 1.02,
    }),
    stylise: inkLines({
      mode: "depth_normal",
      color: "#dcf2ff",
      creaseColor: "#5092cc",
      width: 0.78,
      depthThreshold: 0.018,
      normalThreshold: 0.28,
      crease: 0.52,
      objectId: true,
    }),
    passes: [
      blueprintGridPost({
        minorPx: 14,
        majorStride: 4,
        gridOpacity: 0.014,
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
