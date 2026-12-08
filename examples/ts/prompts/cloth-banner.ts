/** Prompt: physics / cloth-banner. A red cloth banner pinned to a steel pole on a lawn, waving in a steady wind under a clear sky. */
import { defineScene, mesh } from "@motion-sdk/scene";
import { label, post, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [1.2, 3.2, 13.5], target: [0.6, 3.3, 0], fov: 30 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#a9c4e6", intensity: 0.5 } },
      sun: { directional: { direction: [-0.5, -0.7, -0.5], color: "#fff1dc", intensity: 2.6, cast_shadows: true } },
    },
    shadows: { softness: 0.5 },
  },
  environment: { background: { sky: { zenith: "#4f86c6", horizon: "#d3e4f0", ground: "#58763a", sun: null, clouds: null, haze: 0.35 } }, fog: { color: "#cfe0ec", density: 0.008, scatter: 0 }, reflections: "sky" },
  post: post(),
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    ...textMaterials,
    silk: { color: "#b3281d", roughness: 0.6, sheen: 0.4, double_sided: true },
    lawn: { color: "#68884a", roughness: 1, specular: 0 },
    steel: { color: "#c9ccce", metalness: 1, roughness: 0.4 },
  },
  nodes: {
    ground: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "lawn" }), transform: { rotation: [-90, 0, 0] } },
    tag: label("Wind / 5 m/s, steady", [-5.6, 6.1, 0], "t_ink", 0.15),
    index: label("Silk, 4.2 x 2.4 m", [6.8, 6.1, 0], "t_ink", 0.15, "right"),
    pole: { transform: { position: [0, 3, 0] }, mesh: mesh({ cylinder: { radius: 0.05, height: 6 } }, { material: "steel" }) },
    knob: { transform: { position: [0, 6.1, 0] }, mesh: mesh({ sphere: { radius: 0.1 } }, { material: "steel" }) },
    banner: {
      transform: { position: [2.25, 4.8, 0] },
      cloth: { preset: "flag", size: [4.2, 2.4], segments: [28, 16], material: "silk", pins: [{ edge: "left_edge" }], wind: { strength: 5, direction: [1, 0, 0.3], turbulence: 0.5 } },
    },
  },
  timeline: { duration: 6, loop: "once" },
}));

export default scene;
