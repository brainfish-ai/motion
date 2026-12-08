/** Prompt: physics / flood-harbor. Dark teal water pours into a concrete basin and lifts pine crates and a small red-and-white boat. Seen from high on a grey overcast day. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { post, used } from "./_art.ts";

const nodes: Record<string, Node> = {
  ground: { mesh: mesh({ plane: { size: [80, 80] } }, { material: "quay" }), transform: { rotation: [-90, 0, 0] } },
  wallN: { transform: { position: [0, 0.8, -6] }, mesh: mesh({ box: { size: [14, 1.6, 0.6] } }, { material: "stone" }), body: { type: "static" } },
  wallS: { transform: { position: [0, 0.8, 6] }, mesh: mesh({ box: { size: [14, 1.6, 0.6] } }, { material: "stone" }), body: { type: "static" } },
  wallW: { transform: { position: [-7, 0.8, 0] }, mesh: mesh({ box: { size: [0.6, 1.6, 12.6] } }, { material: "stone" }), body: { type: "static" } },
  wallE: { transform: { position: [7, 0.8, 0] }, mesh: mesh({ box: { size: [0.6, 1.6, 12.6] } }, { material: "stone" }), body: { type: "static" } },
  hull: { transform: { position: [-1, 0.5, 1] }, mesh: mesh({ box: { size: [2.6, 0.7, 1.1] } }, { material: "hull" }), body: { buoyancy: 1.2 } },
  cabin: { transform: { position: [-1.4, 1.05, 1] }, mesh: mesh({ box: { size: [0.9, 0.5, 0.8] } }, { material: "cabin" }), body: { buoyancy: 1.2 } },
  water: { transform: { position: [0, 0, 0] }, flood: { size: [13, 11], cells: 64, material: "sea", sources: [{ position: [-5, -4], radius: 1.1, rate: 7, start: 0.3 }] } },
};
for (let i = 0; i < 5; i++) {
  nodes[`crate${i}`] = { transform: { position: [2 + (i % 3) * 1.2, 0.4 + Math.floor(i / 3) * 0.9, -2 + (i % 2) * 2] }, mesh: mesh({ box: { size: [0.8, 0.8, 0.8] } }, { material: "crate" }), body: { buoyancy: 1.5 } };
}

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [11, 12, 18], target: [0, 0.3, 0], fov: 30 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#c3d0dc", intensity: 0.7 } },
      sun: { directional: { direction: [-0.45, -0.8, -0.4], color: "#f6f1e8", intensity: 2.0, cast_shadows: true } },
    },
    shadows: { softness: 0.7 },
  },
  environment: { background: { sky: { zenith: "#94a8bb", horizon: "#dde4e8", ground: "#8b8a85", sun: null, clouds: null, haze: 0.5 } }, fog: { color: "#d6dde2", density: 0.01, scatter: 0 }, reflections: "sky" },
  post: post(),
  physics: { ground: 0 },
  materials: {
    quay: { color: "#8b8a85", roughness: 1, specular: 0 },
    stone: { color: "#9b9992", roughness: 0.9, specular: 0.15 },
    crate: { color: "#b98d58", roughness: 0.85, specular: 0.2 },
    hull: { color: "#b3261e", roughness: 0.4 },
    cabin: { color: "#e6e2d8", roughness: 0.6 },
    sea: { color: "#1d6178", roughness: 0.08, water: { waves: 0.2, scale: 2 } },
  },
  nodes,
  timeline: { duration: 8, loop: "once" },
}));

export default scene;
