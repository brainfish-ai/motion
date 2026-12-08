/** Prompt: worlds / lantern-alley-splats. A night alley modelled entirely as signed-distance Gaussian splats with warm plaster walls and cobbles under a blue-hour sky, lit by two warm lanterns, one slow push. */
import { defineScene } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 2.0, 11], target: [0, 1.7, 0], fov: 30 },
  lighting: { rig: null },
  environment: { background: { solid: "#0f1a38" } },
  post: { tone_mapping: "none", vignette: 0, bloom: 0.3, msaa: 1 },
  nodes: {
    alley: {
      splats: {
        spacing: 0.07,
        falloff: 1,
        light: {
          sun_direction: [-0.4, 0.8, 0.4],
          sun_color: "#9db4ea",
          sun_intensity: 1.0,
          sky: "#33466f",
          ground: "#1f1915",
          lamps: [
            { position: [-2.2, 2.6, 1.2], color: "#ffb27a", intensity: 4, radius: 7 },
            { position: [2.2, 2.2, 0.4], color: "#ff8a5a", intensity: 3.4, radius: 7 },
          ],
        },
        shapes: [
          { shape: { box: { size: [12, 0.2, 14] } }, position: [0, -0.1, -2], color: "#5a5048", noise: 0.5, spacing: 0.1 },
          { shape: { box: { size: [3.2, 6, 12] } }, position: [-4.4, 3, -3], color: "#a8896a", noise: 0.6 },
          { shape: { box: { size: [3.2, 5, 12] } }, position: [4.4, 2.5, -3], color: "#8a6a52", noise: 0.6 },
          { shape: { box: { size: [0.1, 1.4, 1] } }, position: [-2.78, 1.6, 0.8], subtract: true, color: "#ffc070", emissive: true },
          { shape: { cylinder: { radius: 0.05, height: 2.4 } }, position: [-2.2, 1.2, 1.2], color: "#2a2623" },
          { shape: { sphere: { radius: 0.22 } }, position: [-2.2, 2.6, 1.2], color: "#ffd090", emissive: true },
          { shape: { cylinder: { radius: 0.05, height: 2 } }, position: [2.2, 1, 0.4], color: "#2a2623" },
          { shape: { sphere: { radius: 0.2 } }, position: [2.2, 2.2, 0.4], color: "#ffc080", emissive: true },
        ],
      },
    },
  },
  shots: [
    { name: "push", duration: 6, camera: { position: [0, 2.0, 11], target: [0, 1.7, 0], fov: 30 }, to: { position: [0.2, 1.9, 8.2], target: [0, 1.7, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 6, loop: "once" },
});

export default scene;
