/** Prompt: physics / box-tower-collapse. A tower of maple toy blocks with one red painted block takes a hit from a heavy iron ball and tumbles across a grey studio sweep. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { light, post, real, used } from "./_art.ts";

const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [50, 50] } }, { material: "sweep" }), transform: { rotation: [-90, 0, 0] } },
};
// Maple, beech and birch: warm wood tones, 0.3 to 0.45 albedo.
const tones = ["#d9b27c", "#cda26a", "#e0bc8a"] as const;
for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) {
  nodes[`blk${y}_${x}`] = { transform: { position: [(x - 1.5) * 1.02 + (y % 2) * 0.5 - 0.25, 0.5 + y * 1.0, 0] }, ...(y === 4 && x === 2 ? {} : { color: tones[(x + y) % 3] }), mesh: mesh({ box: { size: [1, 1, 1] } }, { material: y === 4 && x === 2 ? "paint" : "block" }), body: { mass: 1, friction: 0.7, bounce: 0.05 } };
}
nodes.ball = { transform: { position: [-9, 3, 0] }, mesh: mesh({ sphere: { radius: 0.7 } }, { material: "ball" }), body: { mass: 40, velocity: [14, 0.5, 0], start: 0.5 } };

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [5, 5.2, 17], target: [0.6, 2.4, 0], fov: 30 },
  lighting: light(1.3),
  environment: { background: { solid: real.sweep }, fog: { color: real.sweep, density: 0.012, scatter: 0 }, reflections: "studio" },
  post: post(),
  physics: { gravity: [0, -9.81, 0], ground: 0, ground_friction: 0.8 },
  materials: {
    sweep: real.paperSweep,
    block: { color: "#ffffff", roughness: 0.7, specular: 0.3 },
    paint: { color: "#b3261e", roughness: 0.45, specular: 0.4 },
    ball: { color: "#55585c", metalness: 1, roughness: 0.35 },
  },
  nodes,
  timeline: { duration: 5, loop: "once" },
}));

export default scene;
