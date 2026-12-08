/** Prompt: worlds / desert-dusk-flyover. Bone dunes raked by a low warm sun, long shadows, ink rocks, a small vermilion sun disc in a bone haze; one crane-up reveal. */
import { defineScene } from "@motion-sdk/scene";
import { bone, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 3.5, 30], target: [0, 4, 0], fov: 30 },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.3 } },
      sun: { directional: { direction: [0.92, -0.28, 0.25], color: "#ffd9b8", intensity: 2.4, cast_shadows: true } },
    },
    shadows: { softness: 0.4 },
  },
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.012, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, sand: { color: "#e4ded2", roughness: 0.95, specular: 0.1 }, rock: { color: "#2a2925", roughness: 0.9 } },
  nodes: {
    dunes: { mesh: { geometry: { terrain: { size: [220, 220], height: 7, scale: 38, ridged: true } }, material: "sand" } },
    rocks: { parent: "dunes", mesh: { geometry: { icosahedron: { radius: 0.5 } }, material: "rock", instances: { on_terrain: { terrain: "dunes", count: 260, scale: [0.4, 2], squash: 0.6, tilt: 25, sink: 0.2, clump: 0.6, max_slope: 28 } } } },
    sunDisc: { transform: { position: [-14, 16, -120] }, mesh: { geometry: { sphere: { radius: 3.2 } }, material: "t_accent" } },
  },
  shots: [
    { name: "crane", duration: 8, camera: { position: [0, 3.5, 30], target: [0, 4, 0], fov: 30 }, to: { position: [0, 15, 38], target: [0, 5, -20], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 8, loop: "once" },
}));

export default scene;
