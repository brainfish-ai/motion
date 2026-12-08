/** Prompt: physics / cloth-banner. A silk banner pinned to a pole, waving in a steady wind. */
import { defineScene, mesh } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [2, 3, 9], target: [1.5, 3.4, 0], fov: 38 },
  lighting: { rig: "golden_hour" },
  environment: { background: { sky: {} } },
  post: { tone_mapping: "agx", bloom: 0.3 },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: { ground: { preset: "gravel", color: "#8f7a62" }, pole: { preset: "brushed_metal" }, silk: { color: "#d8362f", roughness: 0.45, sheen: 0.6, double_sided: true } },
  nodes: {
    ground: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "ground" }), transform: { rotation: [-90, 0, 0] } },
    pole: { transform: { position: [0, 3, 0] }, mesh: mesh({ cylinder: { radius: 0.08, height: 6 } }, { material: "pole" }) },
    knob: { transform: { position: [0, 6.1, 0] }, mesh: mesh({ sphere: { radius: 0.16 } }, { material: "preset:gold" }) },
    banner: {
      transform: { position: [2.25, 4.8, 0] },
      cloth: { preset: "flag", size: [4.2, 2.4], segments: [28, 16], material: "silk", pins: [{ edge: "left_edge" }], wind: { strength: 5, direction: [1, 0, 0.3], turbulence: 0.5 } },
    },
  },
  timeline: { duration: 6, loop: "once" },
});

export default scene;
