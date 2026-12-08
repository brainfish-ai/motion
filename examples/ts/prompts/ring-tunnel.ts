/** Prompt: generative / ring-tunnel. A tunnel of 40 counter-rotating neon rings with a camera that flies straight down it. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const N = 40, SPACING = 2.2;
const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};
for (let i = 0; i < N; i++) {
  const dir = i % 2 ? 1 : -1;
  nodes[`ring${i}`] = { transform: { position: [0, 0, -i * SPACING], rotation: [0, 0, i * 9] } };
  nodes[`band${i}`] = { parent: `ring${i}`, transform: { rotation: [90, 0, 0] }, mesh: mesh({ torus: { radius: 3 - (i % 5) * 0.15, tube: 0.05 } }, { material: i % 3 ? "cyan" : "pink" }) };
  nodes[`tick${i}`] = { parent: `ring${i}`, transform: { position: [3 - (i % 5) * 0.15, 0, 0] }, mesh: mesh({ box: { size: [0.5, 0.18, 0.18] } }, { material: "pink" }) };
  tracks[`spin${i}`] = track(`ring${i}`, "rotation", [key(0, [0, 0, i * 9], "linear"), key(8, [0, 0, i * 9 + dir * 90])]);
}

const scene = defineScene({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [0, 0, 6], target: [0, 0, -20], fov: 70 },
  lighting: { rig: "neon_rim", rig_intensity: 0.5 },
  environment: { background: { solid: "#03020a" }, fog: { color: "#03020a", density: 0.045 } },
  post: { bloom: 1.4, tone_mapping: "agx", chromatic_aberration: 0.25 },
  materials: {
    cyan: { preset: "neon", color: "#35e0ff", emissive_intensity: 2.5 },
    pink: { preset: "neon", color: "#ff2ec4", emissive_intensity: 2.5 },
  },
  nodes,
  timeline: {
    duration: 8,
    loop: "once",
    tracks: { ...tracks, fly: track("$camera", "position", [key(0, [0, 0, 6], "ease_in_out_sine"), key(8, [0, 0, -30])]), aim: track("$camera", "look_at", [key(0, [0, 0, -20], "linear"), key(8, [0, 0, -56])]) },
  },
});

export default scene;
