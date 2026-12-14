import {
  ambientOcclusion,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  track,
  type Node,
} from "@motion-sdk/scene";
import { glitchPost } from "@motion-sdk/shader";

/**
 * 553 — Digital Glitch (Basketball Through Black Slatted Gate)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Recreates the exact composition and arc: an orange basketball glides across a
 * sunlit white court toward a vertical black slatted slicer gate (clean at
 * t=1.5s), explodes into offset horizontal discs and red/cyan RGB glitch trails
 * while passing through the slats (t=3.0s, driven by zero-wasm `glitchPost`),
 * and reassembles cleanly on the right (t=4.5s).
 */

const nodes: Record<string, Node> = {};

// Bright cool-white studio court floor & back wall with diagonal sunlit window bands
nodes.floor = {
  mesh: mesh({ box: { size: [26, 0.12, 16] } }, { material: "courtFloor" }),
  transform: { position: [0, -2.55, 0] },
};
// Crisp white basketball court lines on floor
for (const [lz, tag] of [
  [1.8, "f"],
  [-0.8, "b"],
] as const) {
  nodes[`courtLine_${tag}`] = {
    mesh: mesh({ box: { size: [24, 0.02, 0.08] } }, { material: "lineWhite" }),
    transform: { position: [0, -2.48, lz], rotation: [0, -5, 0] },
  };
}
nodes.backWall = {
  mesh: mesh({ box: { size: [26, 12, 0.2] } }, { material: "wallBase" }),
  transform: { position: [0, 3.0, -5.8] },
};
// Soft diagonal window light strips on the studio back wall
for (let i = 0; i < 4; i++) {
  nodes[`sunBand_${i}`] = {
    mesh: mesh({ box: { size: [1.55, 13.0, 0.06] } }, { material: "wallSun" }),
    transform: { position: [-6.4 + i * 4.2, 2.8, -5.66], rotation: [0, 0, -18] },
  };
}

// Vertical black slatted slicer / louvre gate in the center of the court
nodes.gate = { transform: { position: [0.0, 0.0, 0.0], rotation: [0, -26, 0] } };
nodes.gateSpine = {
  parent: "gate",
  mesh: mesh({ box: { size: [0.16, 4.95, 0.36] } }, { material: "gateBlack" }),
  transform: { position: [0.5, 0.0, 0.0] },
};
nodes.gateBase = {
  parent: "gate",
  mesh: mesh({ box: { size: [1.35, 0.18, 0.62] } }, { material: "gateBlack" }),
  transform: { position: [0.05, -2.4, 0.0] },
};
nodes.gateTop = {
  parent: "gate",
  mesh: mesh({ box: { size: [1.22, 0.18, 0.42] } }, { material: "gateBlack" }),
  transform: { position: [0.0, 2.42, 0.0] },
};
for (let s = 0; s < 17; s++) {
  nodes[`slat_${s}`] = {
    parent: "gate",
    mesh: mesh({ box: { size: [1.14, 0.065, 0.36] } }, { material: "gateSlat" }),
    transform: { position: [0.0, -2.1 + s * 0.265, 0.0] },
  };
}

// --- Intact orange basketball with black rubber seams (visible before & after the gate!) ---
nodes.ballWhole = { transform: { position: [-3.4, 0.35, 0.15] } };
nodes.ballSphere = {
  parent: "ballWhole",
  mesh: mesh({ sphere: { radius: 1.08, segments: 32 } }, { material: "basketball" }),
  transform: { position: [0, 0, 0] },
};
// Equatorial, meridian, and curved side seams hugging the basketball sphere surface (XZ-plane torus)
nodes.seamEq = {
  parent: "ballWhole",
  mesh: mesh({ torus: { radius: 1.084, tube: 0.022 } }, { material: "seamBlack" }),
  transform: { position: [0, 0, 0], rotation: [10, 0, 14] },
};
nodes.seamMer = {
  parent: "ballWhole",
  mesh: mesh({ torus: { radius: 1.084, tube: 0.022 } }, { material: "seamBlack" }),
  transform: { position: [0, 0, 0], rotation: [90, 22, 0] },
};
nodes.seamSideL = {
  parent: "ballWhole",
  mesh: mesh({ torus: { radius: 1.084, tube: 0.021 } }, { material: "seamBlack" }),
  transform: { position: [0, 0, 0], rotation: [52, -24, 38] },
};
nodes.seamSideR = {
  parent: "ballWhole",
  mesh: mesh({ torus: { radius: 1.084, tube: 0.021 } }, { material: "seamBlack" }),
  transform: { position: [0, 0, 0], rotation: [-52, 24, -38] },
};

// --- Glitch-sliced basketball discs + red/cyan horizontal shards (burst at t = 2.2..3.8s!) ---
nodes.sliceRig = { transform: { position: [0.0, 0.25, 0.15], scale: [0.001, 0.001, 0.001] } };
const sliceDefs: Array<[number, number, number, string]> = [
  [1.02, 0.48, -0.32, "basketball"],
  [0.82, 0.72, 0.36, "basketball"],
  [0.62, 0.92, -0.45, "basketball"],
  [0.42, 1.06, 0.58, "basketball"],
  [0.22, 1.12, -0.22, "sliceGrey"],
  [0.02, 1.14, 0.48, "basketball"],
  [-0.18, 1.1, -0.62, "basketball"],
  [-0.38, 1.02, 0.26, "sliceGrey"],
  [-0.58, 0.88, -0.44, "basketball"],
  [-0.78, 0.68, 0.34, "basketball"],
  [-0.96, 0.44, -0.24, "basketball"],
];
sliceDefs.forEach(([sy, r, ox, mat], idx) => {
  nodes[`disc_${idx}`] = {
    parent: "sliceRig",
    mesh: mesh({ cylinder: { radius: r, height: 0.145, segments: 28 } }, { material: mat }),
    transform: { position: [ox, sy, 0] },
  };
  // Vivid red-left & electric-cyan-right horizontal glitch ribbons jutting off each slice
  nodes[`glitchRed_${idx}`] = {
    parent: "sliceRig",
    mesh: mesh({ box: { size: [0.75 + (idx % 3) * 0.38, 0.055, 0.16] } }, { material: "glitchRed" }),
    transform: { position: [ox - r - 0.32, sy + 0.02, 0.08] },
  };
  nodes[`glitchCyan_${idx}`] = {
    parent: "sliceRig",
    mesh: mesh({ box: { size: [0.68 + ((idx + 1) % 3) * 0.4, 0.055, 0.16] } }, { material: "glitchCyan" }),
    transform: { position: [ox + r + 0.3, sy - 0.02, 0.08] },
  };
});

export default defineScene({
  camera: {
    position: [0.4, 0.35, 8.2],
    target: [0.0, -0.05, 0.0],
    fov: 38,
  },
  environment: {
    background: {
      linear_gradient: { from: "#aabcc8", to: "#d6e0e8", angle: 180 },
    },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.5, softness: 1.2, strength: 0.78 }),
    lights: {
      amb: { ambient: { color: "#cedae6", intensity: 0.78 } },
      sun: {
        directional: {
          direction: [-0.45, -0.68, -0.58],
          color: "#ffffff",
          intensity: 2.35,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.6, -0.2, 0.7],
          color: "#d8e6f2",
          intensity: 0.58,
        },
      },
    },
  },
  materials: {
    courtFloor: { color: "#c2ceda", roughness: 0.78 },
    lineWhite: { color: "#f6f8fa", roughness: 0.5 },
    wallBase: { color: "#c8d4df", roughness: 0.88 },
    wallSun: { color: "#e0e8ef", roughness: 0.85 },
    gateBlack: { color: "#0c0f14", roughness: 0.42, metalness: 0.3 },
    gateSlat: { color: "#1e242e", roughness: 0.36, metalness: 0.45 },
    basketball: { color: "#e22c14", roughness: 0.58 },
    seamBlack: { color: "#0e0e10", roughness: 0.55 },
    sliceGrey: { color: "#56606c", roughness: 0.35, metalness: 0.55 },
    glitchRed: { color: "#ff142c", emissive: "#ff1028", emissive_intensity: 2.0, unlit: true },
    glitchCyan: { color: "#08f0ff", emissive: "#00e8ff", emissive_intensity: 2.0, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.58,
    bloom: 0.08,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.65, radius: 0.85, bias: 0.03, power: 1.3, contactShadows: 0.6, contactLength: 0.55 }),
    grade: colorGrade({
      contrast: 1.04,
      saturation: 1.1,
      temperature: -0.05,
    }),
    passes: [
      glitchPost({
        amount: 0.75,
        chromaShift: 0.018,
        bands: 42,
        scanlines: 0.06,
        rate: 16,
        burstWindow: [2.15, 3.85],
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Basketball flies smoothly left -> through gate -> right
      ballPos: track("ballWhole", "position", [
        key(0, [-4.8, 0.42, 0.15]),
        key(1.5, [-2.45, 0.35, 0.15]),
        key(2.35, [-0.55, 0.3, 0.15]),
        key(3.65, [0.55, 0.3, 0.15]),
        key(4.5, [2.35, 0.25, 0.15]),
        key(6.0, [4.8, 0.2, 0.15]),
      ]),
      ballSpin: track("ballWhole", "rotation", [
        key(0, [0, 0, 12]),
        key(6.0, [0, 180, -348]),
      ]),
      // Swap smoothly from intact ball to glitch slices right inside the gate!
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
        key(2.4, [-0.25, 0.3, 0.15]),
        key(2.7, [0.1, 0.32, 0.15]),
        key(3.0, [-0.08, 0.28, 0.15]),
        key(3.3, [0.18, 0.3, 0.15]),
        key(3.6, [0.35, 0.28, 0.15]),
      ]),
    },
  },
});
