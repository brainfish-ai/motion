/** Prompt: physics / box-tower-collapse. A 5x5 tower of wooden blocks takes a heavy ball hit and tumbles. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [50, 50] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
};
const tones = ["#c9944f", "#b8823f", "#d8a460"] as const;
for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) {
  nodes[`blk${y}_${x}`] = { transform: { position: [(x - 1.5) * 1.02 + (y % 2) * 0.5 - 0.25, 0.5 + y * 1.0, 0] }, color: tones[(x + y) % 3], mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "wood" }), body: { mass: 1, friction: 0.7, bounce: 0.05 } };
}
nodes.ball = { transform: { position: [-9, 3, 0] }, mesh: mesh({ sphere: { radius: 0.7 } }, { material: "preset:chrome" }), body: { mass: 40, velocity: [14, 0.5, 0], start: 0.5 } };

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [4, 5, 13], target: [0, 2.6, 0], fov: 40 },
  lighting: { rig: "golden_hour" },
  environment: { background: { sky: {} } },
  post: { tone_mapping: "agx", vignette: 0.25 },
  physics: { gravity: [0, -9.81, 0], ground: 0, ground_friction: 0.8 },
  materials: { floor: { preset: "gravel", color: "#8c7a66" }, wood: { preset: "matte_clay" } },
  nodes,
  timeline: { duration: 5, loop: "once" },
});

export default scene;
