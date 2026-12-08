/** Prompt: worlds / lantern-alley-splats. A moonlit alley modelled entirely as signed-distance Gaussian splats with warm lanterns. */
import { defineScene } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 2.2, 10], target: [0, 1.6, 0], fov: 34, move: { preset: "dolly_in", easing: "ease_in_out_sine" } },
  lighting: { rig: null },
  environment: { background: { linear_gradient: { from: "#243063", to: "#0a0a18", angle: 180 } } },
  post: { tone_mapping: "none", vignette: 0, bloom: 0.3, msaa: 1 },
  nodes: {
    alley: {
      splats: {
        spacing: 0.07,
        falloff: 1,
        light: {
          sun_direction: [-0.4, 0.8, 0.4],
          sun_color: "#8fa4ff",
          sun_intensity: 0.6,
          sky: "#34407a",
          ground: "#1a1626",
          lamps: [
            { position: [-2.2, 2.6, 1.2], color: "#ffb460", intensity: 3, radius: 6 },
            { position: [2.2, 2.2, 0.4], color: "#ff9a50", intensity: 3, radius: 6 },
          ],
        },
        shapes: [
          { shape: { box: { size: [12, 0.2, 14] } }, position: [0, -0.1, -2], color: "#3d4458", noise: 0.5, spacing: 0.1 },
          { shape: { box: { size: [3.2, 6, 12] } }, position: [-4.4, 3, -3], color: "#6f4f4a", noise: 0.6 },
          { shape: { box: { size: [3.2, 5, 12] } }, position: [4.4, 2.5, -3], color: "#55606e", noise: 0.6 },
          { shape: { box: { size: [0.1, 1.4, 1] } }, position: [-2.78, 1.6, 0.8], subtract: true, color: "#ffc070", emissive: true },
          { shape: { cylinder: { radius: 0.05, height: 2.4 } }, position: [-2.2, 1.2, 1.2], color: "#1e202c" },
          { shape: { sphere: { radius: 0.22 } }, position: [-2.2, 2.6, 1.2], color: "#ffd090", emissive: true },
          { shape: { cylinder: { radius: 0.05, height: 2 } }, position: [2.2, 1, 0.4], color: "#1e202c" },
          { shape: { sphere: { radius: 0.2 } }, position: [2.2, 2.2, 0.4], color: "#ffc080", emissive: true },
        ],
      },
    },
  },
  timeline: { duration: 6, loop: "once" },
});

export default scene;
