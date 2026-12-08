/** Prompt: data / radial-equalizer. 48 bars on a ring that breathe like an audio visualiser, seamless loop. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const N = 48;
const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};
for (let i = 0; i < N; i++) {
  const a = (i / N) * Math.PI * 2;
  nodes[`arm${i}`] = { transform: { position: [Math.cos(a) * 3.2, 0, Math.sin(a) * 3.2], rotation: [0, -(a * 180) / Math.PI, 0], scale: [1, 1, 1] } };
  nodes[`bar${i}`] = { parent: `arm${i}`, transform: { position: [0, 0.5, 0] }, mesh: mesh({ box: { size: [0.16, 1, 0.16] } }, { material: i % 2 ? "cyan" : "pink" }) };
  const phase = i * 0.55;
  const h = (t: number) => 0.5 + 1.6 * (0.5 + 0.5 * Math.sin((t / 4) * Math.PI * 2 * 2 + phase));
  tracks[`beat${i}`] = track(`arm${i}`, "scale", [0, 1, 2, 3, 4].map((t) => key(t, [1, h(t), 1], "ease_in_out_sine")));
}
nodes.floor = { mesh: mesh({ plane: { size: [30, 30] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } };

const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 8, 12], target: [0, 0.5, 0], fov: 42, move: { preset: "orbit", easing: "linear" } },
  lighting: { rig: "neon_rim" },
  environment: { background: { solid: "#05040d" } },
  post: { bloom: 1.2, tone_mapping: "agx", vignette: 0.4 },
  materials: {
    floor: { preset: "matte_clay", color: "#07060f" },
    cyan: { preset: "neon", color: "#35e0ff", emissive_intensity: 2.5 },
    pink: { preset: "neon", color: "#ff2ec4", emissive_intensity: 2.5 },
  },
  nodes,
  timeline: { duration: 4, loop: "loop", tracks },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
});

export default scene;
