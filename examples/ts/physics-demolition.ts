/**
 * Rigid-body physics & shatter: a steel wrecking ball bowls through a pyramid
 * of wooden crates, followed by a second ball smashing a brick wall.
 * Simulated once on load so every frame is scrubbable.
 */
import { defineScene, mesh, type Node } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {
  floor: {
    transform: { rotation: [-90, 0, 0] },
    mesh: mesh({ plane: { size: [60, 60] } }, { material: "concrete" }),
  },
};

// Pyramid of 15 crates: 5 at the base, 1 at the peak.
let crateIndex = 0;
for (let row = 0; row < 5; row++) {
  for (let i = 0; i < 5 - row; i++) {
    const x = (i - (4 - row) / 2) * 0.82;
    nodes[`crate${crateIndex++}`] = {
      transform: { position: [x - 1.5, 0.4 + row * 0.8, 0] },
      mesh: mesh({ rounded_box: { size: [0.8, 0.8, 0.8], radius: 0.04 } }, { material: "wood" }),
      body: { shape: { box: { size: [0.8, 0.8, 0.8] } }, mass: 1, friction: 0.7 },
    };
  }
}

nodes.ball = {
  transform: { position: [-9, 0.7, 0] },
  mesh: mesh({ sphere: { radius: 0.7 } }, { material: "steel" }),
  body: { mass: 80, velocity: [13, 0, 0], start: 0.8, bounce: 0.1, friction: 0.3 },
};

nodes.wall = {
  transform: { position: [3.5, 1.25, -1.5] },
  mesh: mesh({ box: { size: [3, 2.5, 0.35] } }, { material: "brick" }),
  shatter: { start: 2.6, pieces: [6, 5, 1], speed: 4, from: [0, 0.2, -0.6] },
};

nodes.ball2 = {
  transform: { position: [3.5, 1.4, -9] },
  mesh: mesh({ sphere: { radius: 0.5 } }, { material: "steel" }),
  body: { mass: 20, velocity: [0, 1.2, 14], start: 2.05, shape: { sphere: { radius: 0.5 } } },
};

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Demolition",
    description:
      "Rigid-body physics: a steel ball bowls over a pyramid of crates, then a second ball smashes a brick wall into chunks (shatter).",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [1, 3.2, 10], target: [0.5, 1, -0.5], fov: 40 },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 1,
    shadows: { softness: 1.5, strength: 0.8 },
  },
  environment: {
    background: { linear_gradient: { from: "#cfd8e3", to: "#8d9db0", angle: 0 } },
    fog: { color: "#b8c4d2", density: 0.03 },
    reflections: "studio",
  },
  materials: {
    concrete: { color: "#9a9a96", roughness: 0.9 },
    wood: {
      color: "#b5814a",
      roughness: 0.7,
      surface: { pattern: "noise", color: "#8a5d33", scale: 6, contrast: 0.5 },
    },
    steel: { preset: "chrome" },
    brick: { color: "#a5523a", roughness: 0.85 },
  },
  nodes,
  timeline: { duration: 6, loop: "once" },
});

export default scene;
