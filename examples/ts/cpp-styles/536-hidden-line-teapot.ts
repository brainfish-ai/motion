/**
 * 536 — Hidden-Line Wireframe Teapot
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Demonstrates Motion SDK's depth-occluded hidden-line wireframe (`hiddenLine`)
 * with luminous mint-cyan parametric surface grid lines on a matte obsidian fill,
 * pouring a glowing amber tea stream into a matching wireframe teacup.
 */
import { pathToFileURL } from "node:url";
import { defineScene, hiddenLine, key, mesh, track, type Node } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// --- Teapot group (pivots to pour amber tea at t = 1.8..4.0s) ---
nodes.teapot = { transform: { position: [-1.45, 0.85, 0], rotation: [8, 14, -10] } };
// Squat bulbous Utah-teapot body + lid dome + foot ring + amber finial knob
nodes.teapotBody = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 1.28, segments: 32 } }, { material: "wireMint" }),
  transform: { position: [0, 0.02, 0], scale: [1.06, 0.84, 1.06] },
};
nodes.teapotFoot = {
  parent: "teapot",
  mesh: mesh({ cylinder: { radius: 0.82, height: 0.26, segments: 24 } }, { material: "wireRim" }),
  transform: { position: [0, -0.96, 0] },
};
nodes.teapotRim = {
  parent: "teapot",
  mesh: mesh({ torus: { radius: 0.74, tube: 0.09 } }, { material: "wireRim" }),
  transform: { position: [0, 0.82, 0] },
};
nodes.teapotLid = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 0.72, segments: 24 } }, { material: "wireRim" }),
  transform: { position: [0, 0.86, 0], scale: [1, 0.34, 1] },
};
nodes.teapotKnob = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 0.18, segments: 16 } }, { material: "wireAmberKnob" }),
  transform: { position: [0, 1.18, 0], scale: [1.18, 0.82, 1.18] },
};
// S-curved teapot spout built from tapered overlapping capsules
nodes.spoutA = {
  parent: "teapot",
  mesh: mesh({ capsule: { radius: 0.22, length: 0.72 } }, { material: "wireSpout" }),
  transform: { position: [1.28, -0.18, 0], rotation: [0, 0, -68] },
};
nodes.spoutB = {
  parent: "teapot",
  mesh: mesh({ capsule: { radius: 0.14, length: 0.68 } }, { material: "wireSpout" }),
  transform: { position: [1.8, 0.14, 0], rotation: [0, 0, -34] },
};
nodes.spoutTip = {
  parent: "teapot",
  mesh: mesh({ cylinder: { radius: 0.11, height: 0.26, segments: 16 } }, { material: "wireSpout" }),
  transform: { position: [2.12, 0.4, 0], rotation: [0, 0, -55] },
};
// Graceful arched ear handle on the left (torus rotated 90° around X into XY plane)
nodes.teapotHandle = {
  parent: "teapot",
  mesh: mesh({ torus: { radius: 0.66, tube: 0.11 } }, { material: "wireSpout" }),
  transform: { position: [-1.22, 0.12, 0], scale: [1.05, 0.88, 1.14], rotation: [90, 0, 16] },
};

// --- Glowing amber tea pouring stream (appears cleanly while teapot tilts) ---
nodes.pourStream = { transform: { position: [0.68, 0.08, 0], scale: [0.001, 0.001, 0.001] } };
for (let i = 0; i < 8; i++) {
  const f = i / 7;
  const x = f * 0.86;
  const y = -f * f * 1.38 - f * 0.05;
  const ang = -Math.atan2(2 * f * 1.38 + 0.05, 0.86) * (180 / Math.PI) + 90;
  nodes[`streamSeg${i}`] = {
    parent: "pourStream",
    mesh: mesh({ capsule: { radius: 0.058, length: 0.24 } }, { material: "teaStream" }),
    transform: { position: [x, y, 0], rotation: [0, 0, ang] },
  };
}

// --- Wireframe teacup on lower-right (open rim so rising amber tea is visible!) ---
nodes.cup = { transform: { position: [1.62, -1.08, 0.12], rotation: [18, -18, 0] } };
nodes.cupLower = {
  parent: "cup",
  mesh: mesh({ sphere: { radius: 0.86, segments: 28 } }, { material: "wireCup" }),
  transform: { position: [0, -0.18, 0], scale: [1.0, 0.58, 1.0] },
};
nodes.cupRim = {
  parent: "cup",
  mesh: mesh({ torus: { radius: 0.84, tube: 0.065 } }, { material: "wireRim" }),
  transform: { position: [0, 0.24, 0] },
};
nodes.cupFoot = {
  parent: "cup",
  mesh: mesh({ cylinder: { radius: 0.5, height: 0.18, segments: 20 } }, { material: "wireRim" }),
  transform: { position: [0, -0.68, 0] },
};
nodes.cupHandle = {
  parent: "cup",
  mesh: mesh({ torus: { radius: 0.34, tube: 0.075 } }, { material: "wireSpout" }),
  transform: { position: [0.92, 0.0, 0], rotation: [90, 0, 0], scale: [1.05, 0.85, 0.96] },
};
// Rising amber tea surface visible inside the open teacup rim
nodes.teaLiquid = {
  parent: "cup",
  mesh: mesh({ cylinder: { radius: 0.76, height: 0.06, segments: 24 } }, { material: "teaSurface" }),
  transform: { position: [0, 0.15, 0], scale: [0.001, 1, 0.001] },
};

const scene = defineScene({
  environment: { background: { solid: "#040a0c" } },
  camera: {
    position: [0.05, 0.55, 8.2],
    target: [0.05, -0.1, 0],
    fov: 36,
  },
  lighting: { rig: "studio_soft", rig_intensity: 0.2 },
  materials: {
    wireMint: hiddenLine({
      mode: "grid",
      color: "#5ff2c6",
      fill: "#040a0c",
      divisions: [28, 16],
      width: 1.45,
      glow: 1.15,
    }),
    wireCup: hiddenLine({
      mode: "grid",
      color: "#5ff2c6",
      fill: "#040a0c",
      divisions: [18, 9],
      width: 1.35,
      glow: 1.1,
    }),
    wireRim: hiddenLine({
      mode: "grid",
      color: "#5ff2c6",
      fill: "#040a0c",
      divisions: [18, 6],
      width: 1.25,
      glow: 1.05,
    }),
    wireSpout: hiddenLine({
      mode: "grid",
      color: "#5ff2c6",
      fill: "#040a0c",
      divisions: [10, 6],
      width: 1.2,
      glow: 1.05,
    }),
    wireAmberKnob: hiddenLine({
      mode: "grid",
      color: "#f2a43b",
      fill: "#040a0c",
      divisions: [10, 6],
      width: 1.4,
      glow: 1.35,
    }),
    teaStream: hiddenLine({
      mode: "grid",
      color: "#f59d3d",
      fill: "#2a1405",
      divisions: [6, 8],
      width: 1.45,
      glow: 1.4,
    }),
    teaSurface: hiddenLine({
      mode: "grid",
      color: "#f09b38",
      fill: "#1a0c04",
      divisions: [12, 6],
      width: 1.3,
      glow: 1.25,
    }),
  },
  nodes,
  post: {
    bloom: 0.28,
    bloom_threshold: 0.85,
    vignette: 0.1,
    tone_mapping: "aces",
  },
  timeline: {
    duration: 6,
    tracks: {
      potRot: track("teapot", "rotation", [
        key(0, [8, 12, -8]),
        key(1.5, [8, 14, -10], "ease_in_out_cubic"),
        key(2.4, [10, 14, -36], "ease_in_out_cubic"),
        key(3.6, [10, 14, -36]),
        key(4.6, [8, 14, -8], "ease_in_out_cubic"),
        key(6, [8, 12, -8], "ease_in_out_cubic"),
      ]),
      potPos: track("teapot", "position", [
        key(0, [-1.45, 0.85, 0]),
        key(1.5, [-1.42, 0.85, 0]),
        key(2.4, [-1.18, 0.96, 0], "ease_in_out_cubic"),
        key(3.6, [-1.18, 0.96, 0]),
        key(4.6, [-1.45, 0.85, 0], "ease_in_out_cubic"),
        key(6, [-1.45, 0.85, 0]),
      ]),
      streamScale: track("pourStream", "scale", [
        key(0, [0.001, 0.001, 0.001]),
        key(2.15, [0.001, 0.001, 0.001]),
        key(2.45, [1, 1, 1], "ease_out_cubic"),
        key(3.55, [1, 1, 1]),
        key(3.95, [0.001, 0.001, 0.001], "ease_in_cubic"),
        key(6, [0.001, 0.001, 0.001]),
      ]),
      teaRise: track("teaLiquid", "position", [
        key(0, [0, 0.06, 0]),
        key(2.3, [0, 0.06, 0]),
        key(3.9, [0, 0.28, 0], "ease_in_out_cubic"),
        key(5.4, [0, 0.28, 0]),
        key(6, [0, 0.06, 0], "ease_in_out_cubic"),
      ]),
      teaGrow: track("teaLiquid", "scale", [
        key(0, [0.001, 1, 0.001]),
        key(2.3, [0.001, 1, 0.001]),
        key(3.9, [0.98, 1, 0.98], "ease_in_out_cubic"),
        key(5.4, [0.98, 1, 0.98]),
        key(6, [0.001, 1, 0.001], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
