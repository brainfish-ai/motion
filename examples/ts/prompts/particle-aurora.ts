/** Prompt: generative / particle-aurora. A restrained aurora: two thin curtains of bone particles over a black ridge, one low vermilion band, sparse stars, a slow drift. */
import { defineScene, key, track } from "@motion-sdk/scene";
import { ink, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 1.5, 12], target: [0, 5.5, -10], fov: 34 },
  lighting: { rig: null, lights: { moon: { directional: { direction: [0.3, -0.4, -0.85], color: "#d6e0ff", intensity: 0.5 } }, fill: { ambient: { color: "#e9e4da", intensity: 0.05 } } } },
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.012, scatter: 0 } },
  post: post({ bloom: 0.35, bloom_threshold: 0.9, vignette: 0.25 }),
  materials: { ...textMaterials, ...surfaces, ridge: { color: "#0a0a09", roughness: 1, specular: 0 } },
  nodes: {
    ridge: { transform: { position: [0, -2, -24] }, mesh: { geometry: { terrain: { size: [140, 40], height: 6, scale: 24, ridged: true } }, material: "ridge" } },
    curtainA: {
      transform: { position: [0, 11, -26] },
      particles: { preset: "sparkles", count: 700, lifetime: 2.5, size: 0.035, glow: 0.8, emitter: { box: { size: [30, 0.1, 0.6] } }, speed: 1.6, direction: [0, -1, 0], spread: 0.5, stretch: 0.9, colors: ["#ece7dd", "#ece7dd88", "#ece7dd00"] },
    },
    curtainB: {
      transform: { position: [6, 12.5, -32] },
      particles: { preset: "sparkles", count: 500, lifetime: 2.5, size: 0.035, glow: 0.6, emitter: { box: { size: [26, 0.1, 0.6] } }, speed: 1.4, direction: [0, -1, 0], spread: 0.5, stretch: 0.9, colors: ["#8c877e", "#8c877e66", "#8c877e00"], seed: 5 },
    },
    ember: {
      transform: { position: [-6, 9.5, -24] },
      particles: { preset: "sparkles", count: 220, lifetime: 2, size: 0.035, glow: 1, emitter: { box: { size: [14, 0.1, 0.5] } }, speed: 0.8, direction: [0, -1, 0], spread: 0.5, stretch: 1, colors: ["#ff4a1c", "#ff4a1c55", "#ff4a1c00"], seed: 9 },
    },
    stars: { transform: { position: [0, 16, -32] }, particles: { preset: "starfield", count: 160, emitter: { sphere: { radius: 40 } }, size: 0.05 } },
  },
  timeline: { duration: 10, loop: "loop", tracks: { drift: track("$camera", "position", [key(0, [-0.6, 1.5, 12], "ease_in_out_sine"), key(5, [0.6, 1.6, 12], "ease_in_out_sine"), key(10, [-0.6, 1.5, 12])]) } },
}));

export default scene;
