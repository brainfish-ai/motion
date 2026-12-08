/** Prompt: worlds / lagoon-atoll. A ring of terrain around a flat lagoon, scattered rocks and shrubs, a reflective sea and a slow orbit. */
import { defineScene } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 16, 34], target: [0, 1.5, 0], fov: 40, move: { preset: "orbit", easing: "linear" } },
  lighting: { rig: "golden_hour" },
  environment: { background: { sky: { clouds: { coverage: 0.4 } } }, fog: { density: 0.006 } },
  post: { tone_mapping: "agx", bloom: 0.35, vignette: 0.2 },
  materials: {
    sea: { color: "#14506b", roughness: 0.2, water: { waves: 0.18, scale: 3, speed: 0.8, reflect: 1 } },
    land: { preset: "gravel", color: "#b69a62" },
    rock: { preset: "rock", color: "#706a6a" },
    palm: { color: "#4f8a3a", shading: "flat" },
  },
  nodes: {
    sea: { mesh: { geometry: { plane: { size: [300, 300] } }, material: "sea" }, transform: { position: [0, -0.2, 0], rotation: [-90, 0, 0] } },
    island: { transform: { position: [0, -0.9, 0] }, mesh: { geometry: { terrain: { size: [46, 46], height: 4.2, scale: 14, flat: { center: [0, 0], radius: 4, falloff: 16 } } }, material: "land" } },
    rocks: {
      parent: "island",
      mesh: { geometry: { icosahedron: { radius: 0.5 } }, material: "rock", instances: { on_terrain: { terrain: "island", count: 140, scale: [0.3, 1.1], squash: 0.5, tilt: 20, sink: 0.12, clump: 0.5, colors: ["#7b7270", "#5d5757"] } } },
    },
    shrubs: {
      parent: "island",
      mesh: { geometry: { cone: { radius: 0.5, height: 1.2, segments: 6 } }, material: "palm", instances: { on_terrain: { terrain: "island", count: 90, scale: [0.6, 1.5], max_slope: 25, clump: 0.7 } } },
    },
  },
  timeline: { duration: 14, loop: "loop" },
});

export default scene;
