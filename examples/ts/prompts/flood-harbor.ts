/** Prompt: physics / flood-harbor. Water pours into a stone basin and lifts floating crates and a small boat. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {
  ground: { mesh: mesh({ plane: { size: [80, 80] } }, { material: "sand" }), transform: { rotation: [-90, 0, 0] } },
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

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [8, 8, 13], target: [0, 0.5, 0], fov: 40 },
  lighting: { rig: "golden_hour" },
  environment: { background: { sky: {} } },
  post: { tone_mapping: "agx", bloom: 0.3 },
  physics: { ground: 0 },
  materials: {
    sand: { preset: "gravel", color: "#b69a72" },
    stone: { preset: "stucco", color: "#b8b2a4" },
    crate: { preset: "matte_clay", color: "#c8873a" },
    hull: { preset: "glossy_plastic", color: "#d23a33" },
    cabin: { preset: "ceramic", color: "#f2efe8" },
    sea: { color: "#2a6a86", roughness: 0.25, water: { waves: 0.2, scale: 2 } },
  },
  nodes,
  timeline: { duration: 8, loop: "once" },
});

export default scene;
