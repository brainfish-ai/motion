/** Prompt: physics / cloth-banner. A vermilion silk banner pinned to a thin ink pole, waving in a steady wind in a bone studio. */
import { defineScene, mesh } from "@motion-sdk/scene";
import { bone, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [1.2, 3.2, 13.5], target: [0.6, 3.3, 0], fov: 30 },
  lighting: light(1.3),
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.02, scatter: 0 }, reflections: "none" },
  post: post(),
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: { ...textMaterials, ...surfaces, silk: { color: "#ff4a1c", roughness: 0.5, sheen: 0.5, double_sided: true } },
  nodes: {
    ground: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "s_cyc" }), transform: { rotation: [-90, 0, 0] } },
    tag: label("Wind / 5 m/s, steady", [-5.6, 6.1, 0], "t_ink", 0.15),
    index: label("Silk, 4.2 x 2.4 m", [6.8, 6.1, 0], "t_stone", 0.15, "right"),
    pole: { transform: { position: [0, 3, 0] }, mesh: mesh({ cylinder: { radius: 0.05, height: 6 } }, { material: "s_ink" }) },
    knob: { transform: { position: [0, 6.1, 0] }, mesh: mesh({ sphere: { radius: 0.1 } }, { material: "s_ink" }) },
    banner: {
      transform: { position: [2.25, 4.8, 0] },
      cloth: { preset: "flag", size: [4.2, 2.4], segments: [28, 16], material: "silk", pins: [{ edge: "left_edge" }], wind: { strength: 5, direction: [1, 0, 0.3], turbulence: 0.5 } },
    },
  },
  timeline: { duration: 6, loop: "once" },
}));

export default scene;
