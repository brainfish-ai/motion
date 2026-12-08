/** Prompt: worlds / lagoon-atoll. An atoll treated like an architectural model: bone land, stone rocks, ink shrubs, a black mirror sea in bone haze, one vermilion buoy; one slow eased arc. */
import { defineScene } from "@motion-sdk/scene";
import { bone, light, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [-30, 26, 38], target: [0, 0, 0], fov: 30 },
  lighting: light(0.9),
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.02, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: {
    ...textMaterials,
    ...surfaces,
    sea: { color: "#1b1a17", roughness: 0.35, water: { waves: 0.1, scale: 3, speed: 0.6, reflect: 0.35 } },
    land: { color: "#e4ded2", roughness: 0.95, specular: 0.1 },
    rock: { color: "#8c877e", roughness: 0.9 },
    palm: { color: "#2a2925", shading: "flat" },
  },
  nodes: {
    sea: { mesh: { geometry: { plane: { size: [300, 300] } }, material: "sea" }, transform: { position: [0, -0.2, 0], rotation: [-90, 0, 0] } },
    island: { transform: { position: [0, -0.9, 0] }, mesh: { geometry: { terrain: { size: [46, 46], height: 4.2, scale: 14, flat: { center: [0, 0], radius: 4, falloff: 16 } } }, material: "land" } },
    rocks: {
      parent: "island",
      mesh: { geometry: { icosahedron: { radius: 0.5 } }, material: "rock", instances: { on_terrain: { terrain: "island", count: 140, scale: [0.3, 1.1], squash: 0.5, tilt: 20, sink: 0.12, clump: 0.5, colors: ["#8c877e", "#a39e94"] } } },
    },
    shrubs: {
      parent: "island",
      mesh: { geometry: { cone: { radius: 0.5, height: 1.2, segments: 6 } }, material: "palm", instances: { on_terrain: { terrain: "island", count: 90, scale: [0.6, 1.5], max_slope: 25, clump: 0.7 } } },
    },
    buoy: { transform: { position: [3.2, 0, 1.5] }, mesh: { geometry: { sphere: { radius: 0.5 } }, material: "s_accent" } },
  },
  shots: [
    { name: "arc", duration: 14, camera: { position: [-30, 26, 38], target: [0, 0, 0], fov: 30 }, to: { position: [8, 24, 46], target: [0, 0, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 14, loop: "once" },
}));

export default scene;
