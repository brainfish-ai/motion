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
  // Late-afternoon sun with cascaded shadows over a procedural sky, so the
  // crates and chunks cast crisp contact shadows instead of sitting in a flat,
  // washed-out studio gradient.
  lighting: {
    rig: null,
    shadows: { softness: 0.7, strength: 0.95, cascades: 2, distance: 30 },
    lights: {
      sun: { directional: { direction: [-0.55, -0.75, -0.4], intensity: 2.4, color: "#fff6ea", cast_shadows: true } },
      fill: { directional: { direction: [0.6, -0.4, 0.7], intensity: 0.35, color: "#bcd0ff" } },
      sky: { ambient: { intensity: 0.22, color: "#c9d6e8" } },
    },
  },
  environment: {
    background: {
      sky: {
        zenith: "#2f5f9e", horizon: "#d9e2ea", ground: "#8f8a80", haze: 0.35,
        sun: { azimuth: 50, elevation: 34, color: "#fff0d8", intensity: 1, glow: 0.6, size: 1 },
        clouds: { coverage: 0.35, layers: 2, color: "#ffffff", shade: "#9aa6b8" },
      },
    },
    fog: { color: "#b9c6d4", density: 0.008 },
    reflections: "studio",
  },
  post: { tone_mapping: "aces", exposure: 0.8, bloom: 0.12, vignette: 0.22, msaa: 4, grade: { contrast: 1.08, saturation: 1.05, temperature: 0.04 } },
  materials: {
    concrete: { color: "#6f6b64", roughness: 0.95, surface: { pattern: "noise", color: "#5c5852", scale: 3, contrast: 0.35 } },
    wood: {
      color: "#a8743f",
      roughness: 0.7,
      surface: { pattern: "noise", color: "#8a5d33", scale: 6, contrast: 0.5 },
    },
    steel: { preset: "chrome" },
    brick: { color: "#a5523a", roughness: 0.85, surface: { pattern: "stucco", color: "#7e3a28", scale: 0.6, contrast: 0.45, bump: 0.5 } },
  },
  nodes,
  timeline: { duration: 6, loop: "once" },
});

export default scene;
