/** Prompt: generative / ring-tunnel. A tunnel of 40 thin bone rings fading into ink fog, every eighth ring vermilion, counter-rotating ticks; the camera glides straight down it. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { ink, post, textMaterials, used } from "./_art.ts";

const N = 32, SPACING = 3;
const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};
for (let i = 0; i < N; i++) {
  const dir = i % 2 ? 1 : -1;
  const hot = i % 8 === 4;
  nodes[`ring${i}`] = { transform: { position: [0, 0, -i * SPACING], rotation: [0, 0, i * 9] } };
  nodes[`band${i}`] = { parent: `ring${i}`, transform: { rotation: [90, 0, 0] }, mesh: mesh({ torus: { radius: 3, tube: hot ? 0.035 : 0.018 } }, { material: hot ? "hotMat" : "ringMat" }) };
  nodes[`tick${i}`] = { parent: `ring${i}`, transform: { position: [3, 0, 0] }, mesh: mesh({ box: { size: [0.36, 0.05, 0.05] } }, { material: hot ? "hotMat" : "ringMat" }) };
  tracks[`spin${i}`] = track(`ring${i}`, "rotation", [key(0, [0, 0, i * 9], "ease_in_out_quart"), key(8, [0, 0, i * 9 + dir * 45])]);
}

const scene = defineScene(used({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { position: [0, 0, 6], target: [0, 0, -20], fov: 44 },
  lighting: { rig: null, lights: { fill: { ambient: { color: "#e9e4da", intensity: 0.2 } } } },
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.06, scatter: 0 } },
  post: post({ bloom: 0 }),
  materials: { ...textMaterials, ringMat: { color: "#000000", roughness: 1, specular: 0, emissive: "#ece7dd", emissive_intensity: 0.9 }, hotMat: { color: "#000000", roughness: 1, specular: 0, emissive: "#ff4a1c", emissive_intensity: 1 } },
  nodes,
  timeline: {
    duration: 8,
    loop: "once",
    tracks: { ...tracks, fly: track("$camera", "position", [key(0, [0, 0, 6], "ease_in_out_quart"), key(8, [0, 0, -40])]), aim: track("$camera", "look_at", [key(0, [0, 0, -20], "ease_in_out_quart"), key(8, [0, 0, -66])]) },
  },
}));

export default scene;
