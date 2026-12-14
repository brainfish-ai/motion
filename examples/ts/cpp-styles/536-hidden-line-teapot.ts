/**
 * 536 — Hidden-Line Wireframe Teapot
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */
import { pathToFileURL } from "node:url";
import { defineScene, hiddenLine, key, mesh, track, type Node } from "@motion-sdk/scene";

const MODEL = "/showcase/cpp-styles/536.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

const nodes: Record<string, Node> = {};

// --- Fuller, Taller Curved Teapot + Smooth S-Curve Spout + Organic Scroll Handle (536.glb!) ---
// Lowered teapot & cup ~20-28px matching LEFT vertical placement & crisp headroom!
nodes.teapot = { transform: { position: [-1.52, -0.78, 0], rotation: [6, 12, -20] } };
nodes.teapotBody = {
  parent: "teapot",
  mesh: mesh(part("teapot_belly"), { material: "wireMint" }),
  transform: { position: [0, 0, 0], scale: [1.0, 1.0, 1.0] },
};
nodes.teapotSpout = {
  parent: "teapot",
  mesh: mesh(part("teapot_spout"), { material: "wireSpout" }),
  transform: { position: [0, 0, 0] },
};
nodes.teapotHandle = {
  parent: "teapot",
  mesh: mesh(part("teapot_handle"), { material: "wireSpout" }),
  transform: { position: [0, 0, 0] },
};
nodes.teapotLid = {
  parent: "teapot",
  mesh: mesh(part("teapot_lid"), { material: "wireRim" }),
  transform: { position: [0, 0, 0] },
};
nodes.teapotKnob = {
  parent: "teapot",
  mesh: mesh({ sphere: { radius: 0.2, segments: 14 } }, { material: "wireAmberKnob" }),
  transform: { position: [0, 2.42, 0], scale: [1.12, 0.86, 1.12] },
};

// --- Bright Copper-Amber Tea Pouring Arc aligned cleanly to the spout lip ---
nodes.pourStream = { transform: { position: [0.92, -0.34, 0], scale: [0.001, 0.001, 0.001] } };
for (let i = 0; i < 11; i++) {
  const f = i / 10;
  const x = f * 1.18;
  const y = -f * f * 1.62 - f * 0.1;
  const ang = -Math.atan2(2 * f * 1.62 + 0.1, 1.18) * (180 / Math.PI) + 90;
  nodes[`streamSeg${i}`] = {
    parent: "pourStream",
    mesh: mesh({ capsule: { radius: 0.056, length: 0.24 } }, { material: "teaStream" }),
    transform: { position: [x, y, 0], rotation: [0, 0, ang] },
  };
}

// --- Open Rounded Convex Lathe Teacup (536.glb — NO stem, NO pedestal, genuinely OPEN mouth!) ---
nodes.cup = { transform: { position: [2.12, -2.38, 0.12], rotation: [14, -16, 0] } };
nodes.cupBody = {
  parent: "cup",
  mesh: mesh(part("teacup"), { material: "wireCup" }),
  transform: { position: [0, 0, 0], scale: [1.05, 1.05, 1.05] },
};
nodes.cupHandle = {
  parent: "cup",
  mesh: mesh({ torus: { radius: 0.34, tube: 0.072 } }, { material: "wireSpout" }),
  transform: { position: [0.98, 0.68, 0], rotation: [90, 0, 0], scale: [1.04, 0.88, 0.96] },
};
// Recessed copper-amber tea liquid surface sitting neatly INSIDE below the open rim!
nodes.teaLiquid = {
  parent: "cup",
  mesh: mesh({ cylinder: { radius: 0.82, height: 0.03, segments: 24 } }, { material: "teaSurface" }),
  transform: { position: [0, 0.96, 0], scale: [0.001, 1, 0.001] },
};

const scene = defineScene({
  environment: { background: { solid: "#020a0d" } },
  camera: {
    position: [0.1, 0.25, 9.2],
    target: [0.15, -0.22, 0],
    fov: 36,
  },
  lighting: { rig: "studio_soft", rig_intensity: 0.2 },
  materials: {
    // Luminous pale mint/cyan wireframe (#9AEFD8) + bright amber-gold (#E69E3E) on sparse airy grid!
    wireMint: hiddenLine({
      mode: "grid",
      color: "#9aefd8",
      fill: "#01090c",
      divisions: [15, 10],
      width: 1.0,
      glow: 0.78,
    }),
    wireCup: hiddenLine({
      mode: "grid",
      color: "#9aefd8",
      fill: "#01090c",
      divisions: [12, 8],
      width: 0.96,
      glow: 0.74,
    }),
    wireRim: hiddenLine({
      mode: "grid",
      color: "#9aefd8",
      fill: "#01090c",
      divisions: [12, 5],
      width: 0.96,
      glow: 0.74,
    }),
    wireSpout: hiddenLine({
      mode: "grid",
      color: "#9aefd8",
      fill: "#01090c",
      divisions: [9, 5],
      width: 0.96,
      glow: 0.74,
    }),
    wireAmberKnob: hiddenLine({
      mode: "grid",
      color: "#e69e3e",
      fill: "#01090c",
      divisions: [9, 5],
      width: 1.12,
      glow: 0.92,
    }),
    teaStream: hiddenLine({
      mode: "grid",
      color: "#e69e3e",
      fill: "#1e0d02",
      divisions: [5, 7],
      width: 1.18,
      glow: 0.96,
    }),
    teaSurface: hiddenLine({
      mode: "grid",
      color: "#e69e3e",
      fill: "#221004",
      divisions: [9, 5],
      width: 1.14,
      glow: 0.92,
    }),
  },
  nodes,
  post: {
    bloom: 0.18,
    bloom_threshold: 0.85,
    vignette: 0.08,
    tone_mapping: "aces",
  },
  timeline: {
    duration: 6,
    tracks: {
      potRot: track("teapot", "rotation", [
        key(0, [6, 12, -16]),
        key(1.5, [6, 12, -20], "ease_in_out_cubic"),
        key(2.5, [8, 12, -36], "ease_in_out_cubic"),
        key(3.5, [8, 12, -36]),
        key(4.5, [6, 12, -14], "ease_in_out_cubic"),
        key(6, [6, 12, -16], "ease_in_out_cubic"),
      ]),
      potPos: track("teapot", "position", [
        key(0, [-1.58, -0.78, 0]),
        key(1.5, [-1.54, -0.74, 0]),
        key(2.5, [-1.72, -0.58, 0], "ease_in_out_cubic"),
        key(3.5, [-1.72, -0.58, 0]),
        key(4.5, [-1.62, -0.8, 0], "ease_in_out_cubic"),
        key(6, [-1.58, -0.78, 0]),
      ]),
      cupShift: track("cup", "position", [
        key(0, [2.14, -2.4, 0.12]),
        key(1.5, [2.14, -2.38, 0.12]),
        key(3.0, [2.1, -2.32, 0.12], "ease_in_out_sine"),
        key(4.5, [2.06, -2.26, 0.12], "ease_in_out_sine"),
        key(6, [2.14, -2.4, 0.12], "ease_in_out_sine"),
      ]),
      streamScale: track("pourStream", "scale", [
        key(0, [0.001, 0.001, 0.001]),
        key(2.15, [0.001, 0.001, 0.001]),
        key(2.45, [1, 1, 1], "ease_out_cubic"),
        key(3.55, [1, 1, 1]),
        key(3.95, [0.001, 0.001, 0.001], "ease_in_cubic"),
        key(6, [0.001, 0.001, 0.001]),
      ]),
      // Liquid stays hidden at 3.0s (below rim) and rises gently inside the recessed cup mouth by 4.5s!
      teaGrow: track("teaLiquid", "scale", [
        key(0, [0.001, 1, 0.001]),
        key(3.0, [0.001, 1, 0.001]),
        key(4.2, [0.92, 1, 0.92], "ease_in_out_cubic"),
        key(5.4, [0.92, 1, 0.92]),
        key(6, [0.001, 1, 0.001], "ease_in_out_cubic"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
