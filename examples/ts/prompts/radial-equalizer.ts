/** Prompt: data / radial-equalizer. 48 thin bone bars on a ring breathe in a travelling wave around one vermilion ring; locked high camera, seamless loop. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { ink, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const N = 48;
const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "s_floor" }), transform: { rotation: [-90, 0, 0] } },
  bpm: { transform: { position: [0, 0.01, 0.15], rotation: [-90, 0, 0] }, text: { content: "128", font: "display_black", size: 0.95, align: "center", letter_spacing: -0.04, material: "t_bone" } },
  unit: { ...label("BPM / Live", [0, 0.01, 0.95], "t_stone", 0.16, "center"), transform: { position: [0, 0.01, 0.95], rotation: [-90, 0, 0] } },
  core: { transform: { position: [0, 0.03, 0] }, mesh: mesh({ torus: { radius: 1.7, tube: 0.025 } }, { material: "s_accent" }) },
};
const tracks: Record<string, Track> = {};
for (let i = 0; i < N; i++) {
  const a = (i / N) * Math.PI * 2;
  nodes[`arm${i}`] = { transform: { position: [Math.cos(a) * 3, 0, Math.sin(a) * 3], rotation: [0, -(a * 180) / Math.PI, 0], scale: [1, 1, 1] } };
  nodes[`bar${i}`] = { parent: `arm${i}`, transform: { position: [0, 0.5, 0] }, mesh: mesh({ box: { size: [0.1, 1, 0.1] } }, { material: "barMat" }) };
  const phase = (i / N) * Math.PI * 4;
  const h = (t: number) => 0.3 + 1.1 * Math.pow(0.5 + 0.5 * Math.sin((t / 4) * Math.PI * 2 + phase), 2);
  tracks[`beat${i}`] = track(`arm${i}`, "scale", [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].map((t) => key(t, [1, h(t), 1], "ease_in_out_sine")));
}

const scene = defineScene(used({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 10.5, 13.5], target: [0, 0.2, 0], fov: 30 },
  lighting: light(1),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.01, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, barMat: { color: "#d9d3c7", roughness: 0.7, specular: 0.3 } },
  nodes,
  timeline: { duration: 4, loop: "loop", tracks },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
}));

export default scene;
