/** Prompt: physics / glass-pane-smash. A red rubber ball smashes a clear pane held between two steel posts in a dark concrete studio; the glass breaks into baked chunks. No sparks. */
import { defineScene, mesh } from "@motion-sdk/scene";
import { light, post, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [5.6, 2.3, 8.4], target: [0, 1.35, 0], fov: 30 },
  lighting: light(1.2),
  environment: { background: { solid: "#1c1d1f" }, fog: { color: "#1c1d1f", density: 0.012, scatter: 0 }, reflections: "studio" },
  post: post(),
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    floor: { color: "#5a5955", roughness: 0.9, specular: 0.2 },
    pane: { preset: "glass", color: "#e8f2ee" },
    frame: { color: "#c3c5c7", metalness: 1, roughness: 0.4 },
    ball: { color: "#b3261e", roughness: 0.5, specular: 0.5 },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [40, 40] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
    postL: { transform: { position: [-1.7, 1.4, 0] }, mesh: mesh({ box: { size: [0.25, 2.8, 0.4] } }, { material: "frame" }), body: { type: "static" } },
    postR: { transform: { position: [1.7, 1.4, 0] }, mesh: mesh({ box: { size: [0.25, 2.8, 0.4] } }, { material: "frame" }), body: { type: "static" } },
    pane: { transform: { position: [0, 1.4, 0] }, mesh: mesh({ box: { size: [3.2, 2.4, 0.12] } }, { material: "pane" }), shatter: { start: 0.9, pieces: [9, 7, 1], speed: 5, from: [0, 1.4, 1] } },
    ball: { transform: { position: [0, 1.4, 8] }, mesh: mesh({ sphere: { radius: 0.5 } }, { material: "ball" }), body: { mass: 30, velocity: [0, 0.3, -12], bounce: 0.2 } },
  },
  timeline: { duration: 4, loop: "once" },
}));

export default scene;
