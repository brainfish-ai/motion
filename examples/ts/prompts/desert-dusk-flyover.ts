/** Prompt: worlds / desert-dusk-flyover. Tan dunes raked by a low orange sun, long blue shadows, dark sandstone rocks, a real sunset sky; one crane-up reveal. */
import { defineScene } from "@motion-sdk/scene";
import { post, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 3.5, 30], target: [0, 4, 0], fov: 30 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#a3b3e0", intensity: 0.9 } },
      sun: { directional: { direction: [0.855, -0.156, 0.494], color: "#ffb877", intensity: 3.2, cast_shadows: true } },
    },
    shadows: { softness: 0.4 },
  },
  environment: { background: { sky: { zenith: "#2a3a68", horizon: "#f3a96f", ground: "#6b5240", sun: { azimuth: -60, elevation: 9, color: "#ffd9a8", size: 2.2, glow: 0.8, intensity: 6 }, clouds: null, haze: 0.55 } }, fog: { color: "#d9a27a", density: 0.008, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { sand: { color: "#d2a872", roughness: 0.95, specular: 0.1 }, rock: { color: "#4a3a2e", roughness: 0.9 } },
  nodes: {
    dunes: { mesh: { geometry: { terrain: { size: [220, 220], height: 7, scale: 38, ridged: true } }, material: "sand" } },
    rocks: { parent: "dunes", mesh: { geometry: { icosahedron: { radius: 0.5 } }, material: "rock", instances: { on_terrain: { terrain: "dunes", count: 260, scale: [0.4, 2], squash: 0.6, tilt: 25, sink: 0.2, clump: 0.6, max_slope: 28 } } } },
  },
  shots: [
    { name: "crane", duration: 8, camera: { position: [0, 3.5, 30], target: [0, 4, 0], fov: 30 }, to: { position: [0, 15, 38], target: [0, 5, -20], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 8, loop: "once" },
}));

export default scene;
