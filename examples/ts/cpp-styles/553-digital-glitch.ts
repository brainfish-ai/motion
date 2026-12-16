import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  track,
  type Instance,
  type Node,
} from "@motion-sdk/scene";
import { glitchPost } from "@motion-sdk/shader";

const MODEL = "/showcase/cpp-styles/553.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 553 — Digital Glitch (Basketball Through Black Slatted Gate)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Desaturated cool blue-grey court floor (#A9C0CD) contrasting luminous blue-white atmospheric wall!
nodes.floor = {
  mesh: mesh({ box: { size: [30, 0.12, 18] } }, { material: "courtFloor", cast_shadows: false }),
  transform: { position: [0, -2.55, 0] },
};
for (const [lz, tag] of [
  [1.8, "f"],
  [0.2, "m"],
  [-1.2, "b"],
] as const) {
  nodes[`courtLine_${tag}`] = {
    mesh: mesh({ box: { size: [26, 0.02, 0.09] } }, { material: "lineWhite", cast_shadows: false }),
    transform: { position: [0, -2.48, lz], rotation: [0, -5, 0] },
  };
}
nodes.backWall = {
  mesh: mesh({ box: { size: [30, 14, 0.2] } }, { material: "wallBase", cast_shadows: false }),
  transform: { position: [0, 3.2, -6.2] },
};
// Soft luminous diagonal window light shafts dissolving into hazy horizon
for (let i = 0; i < 4; i++) {
  nodes[`sunBand_${i}`] = {
    mesh: mesh({ box: { size: [1.85, 14.0, 0.06] } }, { material: "wallSun", cast_shadows: false }),
    transform: { position: [-6.6 + i * 4.4, 3.0, -6.05], rotation: [0, 0, -18] },
  };
}

// --- Vertical Black Slatted Slicer Gate (553.glb — projecting tapered blades + elongated T-foot base, lowered below top header!) ---
nodes.gate = { transform: { position: [0.0, -0.18, 0.0], rotation: [0, -22, 0] } };
nodes.gateSpine = {
  parent: "gate",
  mesh: mesh({ box: { size: [0.12, 4.45, 0.34] } }, { material: "gateBlack" }),
  transform: { position: [0.56, 0.0, 0.0] },
};
nodes.gateBase = {
  parent: "gate",
  mesh: mesh(part("gate_t_base"), { material: "gateBlack" }),
  transform: { position: [0.0, -2.35, 0.0] },
};
nodes.gateTop = {
  parent: "gate",
  mesh: mesh({ box: { size: [1.32, 0.14, 0.44] } }, { material: "gateBlack" }),
  transform: { position: [0.0, 2.22, 0.0] },
};
const bladeInsts: Instance[] = [];
for (let s = 0; s < 16; s++) {
  bladeInsts.push({ position: [0.0, -2.0 + s * 0.268, 0.0] });
}
nodes.gateBlades = {
  parent: "gate",
  mesh: mesh(part("gate_blade"), { material: "gateSlat", instances: { list: bladeInsts } }),
};

// --- Smooth High-Subdivision Vermilion-Orange Basketball + Continuous Curved Rubber Seams (553.glb!) ---
nodes.ballWhole = { transform: { position: [-1.45, 0.56, 0.15] } };
nodes.ballSphere = {
  parent: "ballWhole",
  mesh: mesh(part("basketball"), { material: "basketball" }),
  transform: { position: [0, 0, 0] },
};
nodes.ballSeams = {
  parent: "ballWhole",
  mesh: mesh(part("basketball_seams"), { material: "seamBlack" }),
  transform: { position: [0, 0, 0] },
};

// --- Dense Multi-Scale Horizontal Glitch Slices + Irregular Black/Red/Cyan Micro-Debris (burst at t=2.3..3.7s!) ---
nodes.sliceRig = { transform: { position: [0.0, 0.18, 0.15], scale: [0.001, 0.001, 0.001] } };
const sliceDefs: Array<[number, number, number, number, string]> = [
  [0.98, 0.44, -0.38, 0.09, "basketball"],
  [0.84, 0.64, 0.42, 0.08, "basketball"],
  [0.7, 0.82, -0.52, 0.1, "basketball"],
  [0.54, 0.96, 0.66, 0.085, "basketball"],
  [0.4, 1.04, -0.28, 0.075, "gateBlack"],
  [0.24, 1.1, 0.54, 0.1, "basketball"],
  [0.08, 1.12, -0.68, 0.09, "basketball"],
  [-0.08, 1.1, 0.36, 0.075, "sliceGrey"],
  [-0.24, 1.04, -0.56, 0.095, "basketball"],
  [-0.4, 0.94, 0.46, 0.085, "basketball"],
  [-0.56, 0.82, -0.42, 0.08, "gateBlack"],
  [-0.72, 0.64, 0.34, 0.085, "basketball"],
  [-0.88, 0.44, -0.28, 0.08, "basketball"],
];
sliceDefs.forEach(([sy, r, ox, h, mat], idx) => {
  nodes[`disc_${idx}`] = {
    parent: "sliceRig",
    mesh: mesh({ cylinder: { radius: r, height: h, segments: 24 } }, { material: mat }),
    transform: { position: [ox, sy, 0] },
  };
  nodes[`glitchRed_${idx}`] = {
    parent: "sliceRig",
    mesh: mesh({ box: { size: [0.68 + (idx % 4) * 0.34, 0.036, 0.14] } }, { material: "glitchRed" }),
    transform: { position: [ox - r - 0.28, sy + 0.02, 0.08] },
  };
  nodes[`glitchCyan_${idx}`] = {
    parent: "sliceRig",
    mesh: mesh({ box: { size: [0.64 + ((idx + 2) % 4) * 0.36, 0.036, 0.14] } }, { material: "glitchCyan" }),
    transform: { position: [ox + r + 0.26, sy - 0.02, 0.08] },
  };
});

export default defineScene({
  camera: {
    position: [-3.3, 0.36, 7.6],
    target: [-0.95, -0.05, 0.0],
    fov: 38,
  },
  environment: {
    background: {
      linear_gradient: { from: "#c2d6e2", to: "#f5f7f8", angle: 180 },
    },
    fog: atmosphericFog({
      color: "#edf3f7",
      density: 0.024,
      height: 1.5,
      heightFalloff: 6.0,
      start: 8.0,
      maxOpacity: 0.45,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 0.65, softness: 0.72, strength: 0.94 }),
    lights: {
      amb: { ambient: { color: "#dce8f2", intensity: 0.74 } },
      sun: {
        directional: {
          direction: [-0.52, -0.58, -0.62],
          color: "#ffffff",
          intensity: 2.75,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.6, -0.2, 0.7],
          color: "#d4e6f6",
          intensity: 0.5,
        },
      },
    },
  },
  materials: {
    // Desaturated cool blue-grey court floor (#A9C0CD) cleanly separated from luminous blue-white wall!
    courtFloor: { color: "#a9c0cd", roughness: 0.46 },
    lineWhite: { color: "#f6f9fc", roughness: 0.42 },
    wallBase: { color: "#dfe9f0", roughness: 0.9 },
    wallSun: { color: "#f8fafb", emissive: "#eef4f8", emissive_intensity: 0.25, roughness: 0.86 },
    gateBlack: { color: "#05070c", roughness: 0.4, metalness: 0.28 },
    gateSlat: { color: "#090e18", roughness: 0.34, metalness: 0.42 },
    // Vivid saturated vermilion-orange basketball (#FF4816)!
    basketball: {
      color: "#ff4816",
      roughness: 0.72,
      surface: { pattern: "gravel", bump: 0.56, scale: 24, contrast: 0.18 },
    },
    seamBlack: { color: "#08090c", roughness: 0.68 },
    sliceGrey: { color: "#2c3440", roughness: 0.4, metalness: 0.45 },
    glitchRed: { color: "#ff1630", emissive: "#ff122c", emissive_intensity: 1.9, unlit: true },
    glitchCyan: { color: "#08ecff", emissive: "#00e4ff", emissive_intensity: 1.9, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.52,
    bloom: 0.12,
    bloom_threshold: 0.92,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.68, radius: 0.82, bias: 0.03, power: 1.35, contactShadows: 0.72, contactLength: 0.6 }),
    grade: colorGrade({
      contrast: 1.08,
      saturation: 1.16,
      temperature: -0.06,
    }),
    passes: [
      // Restrained screen glitch so fragmentation stays concentrated on the object-space basketball slices!
      glitchPost({
        amount: 0.26,
        chromaShift: 0.005,
        bands: 42,
        scanlines: 0.02,
        rate: 16,
        burstWindow: [2.45, 3.55],
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Deeper terminal yaw orbit so 4.5s obstacle turns edge-on (~60px wide) with clean clearance from ball!
      camPos: track("$camera", "position", [
        key(0, [-4.5, 0.36, 7.0]),
        key(1.5, [-3.3, 0.34, 7.7], "ease_in_out_sine"),
        key(3.0, [0.35, 0.32, 8.2], "ease_in_out_sine"),
        key(4.5, [5.4, 0.3, 6.6], "ease_in_out_sine"),
        key(6.0, [-4.5, 0.36, 7.0], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-1.4, 0.0, 0.0]),
        key(1.5, [-0.95, -0.02, 0.0], "ease_in_out_sine"),
        key(3.0, [0.05, -0.06, 0.0], "ease_in_out_sine"),
        key(4.5, [1.75, -0.1, 0.0], "ease_in_out_sine"),
        key(6.0, [-1.4, 0.0, 0.0], "ease_in_out_cubic"),
      ]),
      // Basketball descends smoothly to y≈161 at 4.5s with clean separation from the narrow edge-on gate!
      ballPos: track("ballWhole", "position", [
        key(0, [-2.5, 0.7, 0.15]),
        key(1.5, [-1.52, 0.5, 0.15], "ease_in_out_sine"),
        key(2.35, [-0.42, 0.28, 0.15]),
        key(3.65, [0.55, 0.0, 0.15]),
        key(4.5, [2.05, -0.44, 0.15], "ease_in_out_sine"),
        key(6.0, [3.2, -0.68, 0.15]),
      ]),
      ballSpin: track("ballWhole", "rotation", [
        key(0, [14, -20, 24]),
        key(4.5, [8, 72, -165], "ease_in_out_sine"),
        key(6.0, [14, 160, -240], "ease_in_out_sine"),
      ]),
      ballScale: track("ballWhole", "scale", [
        key(0, [1, 1, 1]),
        key(2.25, [1, 1, 1]),
        key(2.42, [0.001, 0.001, 0.001]),
        key(3.58, [0.001, 0.001, 0.001]),
        key(3.75, [1, 1, 1]),
        key(6.0, [1, 1, 1]),
      ]),
      sliceScale: track("sliceRig", "scale", [
        key(0, [0.001, 0.001, 0.001]),
        key(2.25, [0.001, 0.001, 0.001]),
        key(2.42, [1, 1, 1]),
        key(3.58, [1, 1, 1]),
        key(3.75, [0.001, 0.001, 0.001]),
        key(6.0, [0.001, 0.001, 0.001]),
      ]),
      sliceJitter: track("sliceRig", "position", [
        key(2.4, [-0.25, 0.24, 0.15]),
        key(2.7, [0.1, 0.26, 0.15]),
        key(3.0, [-0.08, 0.2, 0.15]),
        key(3.3, [0.18, 0.22, 0.15]),
        key(3.6, [0.35, 0.18, 0.15]),
      ]),
    },
  },
});
