/** Prompt: worlds / lagoon-atoll. An atoll in daylight: pale coral sand, grey-brown rocks, green shrubs, turquoise water under a clear tropical sky, one red buoy; one slow eased arc. */
import { defineScene } from "@motion-sdk/scene";
import { post, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [-30, 26, 38], target: [0, 0, 0], fov: 30 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#a9c4e6", intensity: 0.45 } },
      sun: { directional: { direction: [-0.45, -0.75, -0.35], color: "#fff1dc", intensity: 2.0, cast_shadows: true } },
    },
    shadows: { softness: 0.5 },
  },
  environment: { background: { sky: { zenith: "#4f8fd0", horizon: "#d4e7f1", ground: "#7fb7c4", sun: null, clouds: null, haze: 0.45 } }, fog: { color: "#cfe3ec", density: 0.006, scatter: 0 }, reflections: "sky" },
  post: post(),
  materials: {
    sea: { color: "#0f7d92", roughness: 0.25, water: { waves: 0.1, scale: 3, speed: 0.6, reflect: 0.3 } },
    land: { color: "#c9b58a", roughness: 0.95, specular: 0.1 },
    rock: { color: "#7b7367", roughness: 0.9 },
    palm: { color: "#43632e", shading: "flat" },
    buoy: { color: "#c8321e", roughness: 0.5 },
  },
  nodes: {
    sea: { mesh: { geometry: { plane: { size: [300, 300] } }, material: "sea" }, transform: { position: [0, -0.2, 0], rotation: [-90, 0, 0] } },
    island: { transform: { position: [0, -0.9, 0] }, mesh: { geometry: { terrain: { size: [46, 46], height: 4.2, scale: 14, flat: { center: [0, 0], radius: 4, falloff: 16 } } }, material: "land" } },
    rocks: {
      parent: "island",
      mesh: { geometry: { icosahedron: { radius: 0.5 } }, material: "rock", instances: { on_terrain: { terrain: "island", count: 140, scale: [0.3, 1.1], squash: 0.5, tilt: 20, sink: 0.12, clump: 0.5, colors: ["#7b7367", "#8f8679"] } } },
    },
    shrubs: {
      parent: "island",
      mesh: { geometry: { cone: { radius: 0.5, height: 1.2, segments: 6 } }, material: "palm", instances: { on_terrain: { terrain: "island", count: 90, scale: [0.6, 1.5], max_slope: 25, clump: 0.7 } } },
    },
    buoy: { transform: { position: [3.2, 0, 1.5] }, mesh: { geometry: { sphere: { radius: 0.5 } }, material: "buoy" } },
  },
  shots: [
    { name: "arc", duration: 14, camera: { position: [-30, 26, 38], target: [0, 0, 0], fov: 30 }, to: { position: [8, 24, 46], target: [0, 0, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 14, loop: "once" },
}));

export default scene;
