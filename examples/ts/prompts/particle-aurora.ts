/** Prompt: generative / particle-aurora. Layered particle curtains over a dark ridge, tuned with colour gradients and fog. */
import { defineScene, key, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 1.5, 12], target: [0, 4, -10], fov: 55 },
  lighting: { rig: "moonlight" },
  environment: { background: { linear_gradient: { from: "#020611", to: "#0b1a2e", angle: 0 } }, fog: { color: "#050c1a", density: 0.01 } },
  post: { bloom: 1.2, bloom_threshold: 0.5, tone_mapping: "agx", vignette: 0.35 },
  materials: { ridge: { preset: "rock", color: "#0b1018" } },
  nodes: {
    ridge: { transform: { position: [0, -2, -24] }, mesh: { geometry: { terrain: { size: [140, 40], height: 6, scale: 24, ridged: true } }, material: "ridge" } },
    curtainA: {
      transform: { position: [0, 3, -14] },
      particles: { preset: "sparkles", count: 3000, lifetime: 3, size: 0.1, glow: 3, emitter: { box: { size: [44, 0.3, 3] } }, speed: 4.5, direction: [0, 1, 0], spread: 3, stretch: 0.6, colors: ["#3dffb0", "#35c2ff", "#6a4dff00"] },
    },
    curtainB: {
      transform: { position: [6, 5, -20] },
      particles: { preset: "sparkles", count: 2200, lifetime: 3, size: 0.12, glow: 3, emitter: { box: { size: [36, 0.3, 3] } }, speed: 3.5, direction: [0, 1, 0], spread: 3, stretch: 0.6, colors: ["#b84dff", "#ff4de1", "#ff4de100"], seed: 5 },
    },
    stars: { transform: { position: [0, 14, -30] }, particles: { preset: "starfield", count: 500, emitter: { sphere: { radius: 40 } }, size: 0.08 } },
  },
  timeline: { duration: 10, loop: "loop", tracks: { drift: track("$camera", "position", [key(0, [-1.2, 1.5, 12], "ease_in_out_sine"), key(5, [1.2, 1.7, 12], "ease_in_out_sine"), key(10, [-1.2, 1.5, 12])]) } },
});

export default scene;
