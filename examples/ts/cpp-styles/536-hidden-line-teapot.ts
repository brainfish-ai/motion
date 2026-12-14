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

// --- Teapot group (broader squat vessel, longer swept-up spout, anticipatory 22° tilt at 1.5s!) ---
nodes.teapot = { transform: { position: [-1.42, 0.68, 0], rotation: [8, 14, -22] } };
nodes.teapotBody = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 1.38, segments: 32 } }, { material: "wireMint" }),
  transform: { position: [0, 0.0, 0], scale: [1.14, 0.78, 1.12] },
};
nodes.teapotFoot = {
  parent: "teapot",
  mesh: mesh({ cylinder: { radius: 0.88, height: 0.14, segments: 24 } }, { material: "wireRim" }),
  transform: { position: [0, -0.98, 0] },
};
nodes.teapotRim = {
  parent: "teapot",
  mesh: mesh({ torus: { radius: 0.82, tube: 0.08 } }, { material: "wireRim" }),
  transform: { position: [0, 0.84, 0] },
};
nodes.teapotLid = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 0.8, segments: 24 } }, { material: "wireRim" }),
  transform: { position: [0, 0.9, 0], scale: [1, 0.36, 1] },
};
nodes.teapotKnob = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 0.19, segments: 16 } }, { material: "wireAmberKnob" }),
  transform: { position: [0, 1.24, 0], scale: [1.18, 0.82, 1.18] },
};
// Longer continuously tapered swept-up S-curved spout (~85px exposed reach!)
nodes.spoutA = {
  parent: "teapot",
  mesh: mesh({ capsule: { radius: 0.26, length: 0.88 } }, { material: "wireSpout" }),
  transform: { position: [1.46, -0.14, 0], rotation: [0, 0, -64] },
};
nodes.spoutB = {
  parent: "teapot",
  mesh: mesh({ capsule: { radius: 0.16, length: 0.84 } }, { material: "wireSpout" }),
  transform: { position: [2.12, 0.22, 0], rotation: [0, 0, -34] },
};
nodes.spoutTip = {
  parent: "teapot",
  mesh: mesh({ cylinder: { radius: 0.11, height: 0.34, segments: 16 } }, { material: "wireSpout" }),
  transform: { position: [2.52, 0.56, 0], rotation: [0, 0, -52] },
};
// Substantial smooth oval ear handle on the left
nodes.teapotHandle = {
  parent: "teapot",
  mesh: mesh({ torus: { radius: 0.74, tube: 0.125 } }, { material: "wireSpout" }),
  transform: { position: [-1.42, 0.1, 0], scale: [1.06, 0.88, 1.16], rotation: [90, 0, 14] },
};

// --- Copper-orange tea pouring stream anchored from spout mouth into cup interior! ---
nodes.pourStream = { transform: { position: [0.92, -0.02, 0], scale: [0.001, 0.001, 0.001] } };
for (let i = 0; i < 9; i++) {
  const f = i / 8;
  const x = f * 0.96;
  const y = -f * f * 1.22 - f * 0.08;
  const ang = -Math.atan2(2 * f * 1.22 + 0.08, 0.96) * (180 / Math.PI) + 90;
  nodes[`streamSeg${i}`] = {
    parent: "pourStream",
    mesh: mesh({ capsule: { radius: 0.056, length: 0.24 } }, { material: "teaStream" }),
    transform: { position: [x, y, 0], rotation: [0, 0, ang] },
  };
}

// --- Open Tapered Wireframe Teacup (stacked contour rings + clear open interior for copper liquid!) ---
nodes.cup = { transform: { position: [1.88, -1.18, 0.12], rotation: [18, -16, 0] } };
nodes.cupWall = {
  parent: "cup",
  mesh: mesh({ cone: { radius: 0.92, height: 1.32, segments: 24 } }, { material: "wireCup" }),
  transform: { position: [0, -0.18, 0], rotation: [180, 0, 0] },
};
nodes.cupRim = {
  parent: "cup",
  mesh: mesh({ torus: { radius: 0.91, tube: 0.042 } }, { material: "wireRim" }),
  transform: { position: [0, 0.46, 0] },
};
nodes.cupFoot = {
  parent: "cup",
  mesh: mesh({ cylinder: { radius: 0.46, height: 0.12, segments: 20 } }, { material: "wireRim" }),
  transform: { position: [0, -0.86, 0] },
};
nodes.cupHandle = {
  parent: "cup",
  mesh: mesh({ torus: { radius: 0.36, tube: 0.068 } }, { material: "wireSpout" }),
  transform: { position: [0.96, 0.06, 0], rotation: [90, 0, 0], scale: [1.05, 0.86, 0.96] },
};
// Unobstructed copper-orange tea liquid surface filling the open cup mouth by 4.5s!
nodes.teaLiquid = {
  parent: "cup",
  mesh: mesh({ cylinder: { radius: 0.84, height: 0.04, segments: 24 } }, { material: "teaSurface" }),
  transform: { position: [0, 0.48, 0], scale: [0.001, 1, 0.001] },
};

const scene = defineScene({
  environment: { background: { solid: "#02090b" } },
  camera: {
    position: [0.1, 0.52, 9.2],
    target: [0.1, -0.08, 0],
    fov: 36,
  },
  lighting: { rig: "studio_soft", rig_intensity: 0.18 },
  materials: {
    // Muted seafoam wireframe (~#83c9b5) & subdued copper-orange (~#cf8d39) accents!
    wireMint: hiddenLine({
      mode: "grid",
      color: "#83c9b5",
      fill: "#02090b",
      divisions: [28, 16],
      width: 1.05,
      glow: 0.82,
    }),
    wireCup: hiddenLine({
      mode: "grid",
      color: "#83c9b5",
      fill: "#02090b",
      divisions: [20, 11],
      width: 1.0,
      glow: 0.78,
    }),
    wireRim: hiddenLine({
      mode: "grid",
      color: "#83c9b5",
      fill: "#02090b",
      divisions: [18, 5],
      width: 0.95,
      glow: 0.76,
    }),
    wireSpout: hiddenLine({
      mode: "grid",
      color: "#83c9b5",
      fill: "#02090b",
      divisions: [12, 6],
      width: 0.95,
      glow: 0.76,
    }),
    wireAmberKnob: hiddenLine({
      mode: "grid",
      color: "#cf8d39",
      fill: "#02090b",
      divisions: [10, 6],
      width: 1.1,
      glow: 0.95,
    }),
    teaStream: hiddenLine({
      mode: "grid",
      color: "#cf8d39",
      fill: "#201004",
      divisions: [6, 8],
      width: 1.15,
      glow: 1.05,
    }),
    teaSurface: hiddenLine({
      mode: "grid",
      color: "#cf8d39",
      fill: "#261205",
      divisions: [14, 7],
      width: 1.15,
      glow: 1.1,
    }),
  },
  nodes,
  post: {
    bloom: 0.2,
    bloom_threshold: 0.88,
    vignette: 0.08,
    tone_mapping: "aces",
  },
  timeline: {
    duration: 6,
    tracks: {
      potRot: track("teapot", "rotation", [
        key(0, [8, 12, -16]),
        key(1.5, [8, 14, -22], "ease_in_out_cubic"),
        key(2.5, [10, 14, -38], "ease_in_out_cubic"),
        key(3.5, [10, 14, -38]),
        key(4.5, [8, 14, -4], "ease_in_out_cubic"),
        key(6, [8, 12, -16], "ease_in_out_cubic"),
      ]),
      potPos: track("teapot", "position", [
        key(0, [-1.42, 0.68, 0]),
        key(1.5, [-1.36, 0.72, 0]),
        key(2.5, [-1.18, 0.86, 0], "ease_in_out_cubic"),
        key(3.5, [-1.18, 0.86, 0]),
        key(4.5, [-1.52, 0.62, 0], "ease_in_out_cubic"),
        key(6, [-1.42, 0.68, 0]),
      ]),
      cupShift: track("cup", "position", [
        key(0, [1.9, -1.24, 0.12]),
        key(1.5, [1.9, -1.22, 0.12]),
        key(3.0, [1.86, -1.16, 0.12], "ease_in_out_sine"),
        key(4.5, [1.82, -1.04, 0.12], "ease_in_out_sine"),
        key(6, [1.9, -1.24, 0.12], "ease_in_out_sine"),
      ]),
      streamScale: track("pourStream", "scale", [
        key(0, [0.001, 0.001, 0.001]),
        key(2.15, [0.001, 0.001, 0.001]),
        key(2.45, [1, 1, 1], "ease_out_cubic"),
        key(3.55, [1, 1, 1]),
        key(3.95, [0.001, 0.001, 0.001], "ease_in_cubic"),
        key(6, [0.001, 0.001, 0.001]),
      ]),
      teaGrow: track("teaLiquid", "scale", [
        key(0, [0.001, 1, 0.001]),
        key(2.3, [0.001, 1, 0.001]),
        key(3.8, [0.96, 1, 0.96], "ease_in_out_cubic"),
        key(5.4, [0.96, 1, 0.96]),
        key(6, [0.001, 1, 0.001], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
