/** Prompt: product / gold-knot-turntable. One gold object turning on an ink plinth in a bone studio, locked camera, seamless loop. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { bone, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 2.3, 9], target: [0, 1.25, 0], fov: 30 },
  lighting: light(1),
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.035, scatter: 0 }, reflections: "studio" },
  post: post({ dof: { focus: "hero", aperture: 2.8 } }),
  materials: { ...textMaterials, ...surfaces, gold: { preset: "gold", roughness: 0.22 } },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "s_cyc" }), transform: { rotation: [-90, 0, 0] } },
    plinth: { transform: { position: [0, 0.35, 0] }, mesh: mesh({ cylinder: { radius: 1.1, height: 0.7 } }, { material: "s_ink" }) },
    hero: { transform: { position: [0, 1.62, 0], rotation: [0, 0, 0] }, mesh: mesh({ torus_knot: { radius: 0.55, tube: 0.19 } }, { material: "gold" }) },
    tag: label("Object 01 / 18k gold", [-2.05, 3.45, 0], "t_ink", 0.12),
    index: label("01", [2.05, 3.45, 0], "t_stone", 0.12, "right"),
    dot: { transform: { position: [-2.0, 3.2, 0] }, mesh: mesh({ sphere: { radius: 0.035 } }, { material: "t_accent" }) },
  },
  timeline: {
    duration: 8,
    loop: "loop",
    tracks: { spin: track("hero", "rotation", [key(0, [0, 0, 0], "linear"), key(8, [0, 360, 0])]) },
  },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
}));

export default scene;
