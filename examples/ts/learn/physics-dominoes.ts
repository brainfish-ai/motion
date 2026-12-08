/**
 * Learn: "Physics and Gaussian splats that scrub like keyframes".
 * Twenty dominoes on a curve, built with a plain TypeScript loop. A ball is
 * thrown into the first one. The world is simulated once when the scene
 * loads, so frame 66 is the same whether you play to it or jump to it.
 *
 *   npx tsx examples/ts/learn/physics-dominoes.ts > dominoes.json
 *   motion-sdk render dominoes.json -t 2.5 -o dominoes.png
 */
import { defineScene, type Node } from "@motion-sdk/scene";

const COUNT = 20;
const dominoes: Record<string, Node> = {};
for (let i = 0; i < COUNT; i++) {
  // An S-curve: x walks forward, z swings, and each tile faces along the path.
  const u = i / (COUNT - 1);
  const x = -4.2 + u * 8.4;
  const z = Math.sin(u * Math.PI * 1.5) * 1.1;
  const dz = Math.cos(u * Math.PI * 1.5) * 1.1 * Math.PI * 1.5 / 8.4;
  const yaw = -Math.atan(dz) * 180 / Math.PI;
  dominoes[`domino_${i}`] = {
    transform: { position: [x, 0.5, z], rotation: [0, yaw, 0] },
    mesh: { geometry: { rounded_box: { size: [0.16, 1, 0.5], radius: 0.03 } }, material: i % 5 === 4 ? "accent" : "tile", cast_shadows: true },
    body: { mass: 1, friction: 0.5, bounce: 0.05 },
  };
}

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  seed: 7,
  camera: { position: [-1.5, 4.2, 8.5], target: [0.4, 0.4, 0], fov: 38 },
  lighting: { rig: "studio_soft" },
  environment: { background: { solid: "#0a0a0a" }, fog: { color: "#0a0a0a", density: 0.06 } },
  post: { tone_mapping: "agx", vignette: 0.3 },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    floor: { preset: "matte_clay", color: "#1c1e24" },
    tile: { preset: "ceramic", color: "#ededed" },
    accent: { preset: "glossy_plastic", color: "#ff6a3d" },
    ball: { preset: "chrome" },
  },
  nodes: {
    floor: { mesh: { geometry: { plane: { size: [120, 120] } }, material: "floor", receive_shadows: true }, transform: { rotation: [-90, 0, 0] } },
    ...dominoes,
    ball: {
      transform: { position: [-6.2, 0.35, 0] },
      mesh: { geometry: { sphere: { radius: 0.3 } }, material: "ball", cast_shadows: true },
      body: { mass: 4, velocity: [6, 0, 0.4] },
    },
  },
  timeline: { duration: 5, loop: "once" },
});

if (import.meta.main) console.log(JSON.stringify(scene));

export default scene;
