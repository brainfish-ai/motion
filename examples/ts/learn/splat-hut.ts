/**
 * Learn: "Physics and Gaussian splats that scrub like keyframes".
 * A hut on a rock, made only of signed-distance shapes that Motion SDK
 * samples into Gaussian splats, with moonlight, soft shadows and a warm lamp
 * baked into the colours when the scene loads.
 *
 *   npx tsx examples/ts/learn/splat-hut.ts > hut.json
 *   motion-sdk render hut.json -t 2 -o hut.png
 */
import { defineScene } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [5.5, 3.2, 8], target: [0, 1.4, 0], fov: 34, move: { preset: "arc", easing: "ease_in_out_sine" } },
  environment: { background: { radial_gradient: { inner: "#141a2b", outer: "#04050a" } } },
  post: { tone_mapping: "agx", bloom: 0.6, vignette: 0.35 },
  nodes: {
    hut: {
      splats: {
        spacing: 0.06,
        falloff: 1,
        light: {
          sun_direction: [-0.6, 0.8, 0.4],
          sun_intensity: 0.55,
          shadows: true,
          lamps: [{ position: [-2, 1.4, 1.5], color: "#ffb25e", intensity: 3, radius: 5 }],
        },
        shapes: [
          { shape: { ellipsoid: { radii: [4.2, 0.9, 3.4] } }, position: [0, -0.35, 0], color: "#3d4250", noise: 0.6, spacing: 0.09 },
          { shape: { box: { size: [2.6, 2, 2.2], round: 0.06 } }, position: [0, 1.4, 0], color: "#8a6a55", noise: 0.25 },
          { shape: { box: { size: [3.1, 0.25, 2.7], round: 0.05 } }, position: [0, 2.5, 0], rotation: [0, 0, 8], color: "#4a3a33", noise: 0.4 },
          { shape: { box: { size: [0.7, 0.8, 0.6] } }, position: [0.55, 1.5, 1.05], subtract: true, color: "#ffc070", emissive: true },
          { shape: { box: { size: [0.6, 1.3, 0.6] } }, position: [-0.6, 1.0, 1.05], subtract: true, color: "#1b1410" },
          { shape: { cylinder: { radius: 0.06, height: 1.8 } }, position: [-2, 0.9, 1.5], color: "#2b2b30" },
          { shape: { sphere: { radius: 0.16 } }, position: [-2, 1.85, 1.5], color: "#ffd59a", emissive: true },
        ],
      },
    },
  },
  timeline: { duration: 6, loop: "once" },
});

if (import.meta.main) console.log(JSON.stringify(scene));

export default scene;
