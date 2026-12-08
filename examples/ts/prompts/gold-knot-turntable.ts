/** Prompt: product / gold-knot-turntable. A hero object on a pedestal with a slow orbit. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 1.6, 7], target: [0, 1, 0], fov: 34, move: { preset: "orbit", easing: "linear" } },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#222a3b", outer: "#07090f" } } },
  post: { bloom: 0.25, vignette: 0.3, tone_mapping: "agx" },
  materials: {
    stage: { preset: "matte_clay", color: "#20242e" },
    plinth: { preset: "ceramic", color: "#e9e4da" },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [40, 40] } }, { material: "stage" }), transform: { rotation: [-90, 0, 0] } },
    plinth: { transform: { position: [0, 0.3, 0] }, mesh: mesh({ cylinder: { radius: 1.3, height: 0.6 } }, { material: "plinth" }) },
    hero: { transform: { position: [0, 1.75, 0] }, mesh: mesh({ torus_knot: { radius: 0.7, tube: 0.24 } }, { material: "preset:gold" }) },
  },
  timeline: {
    duration: 8,
    loop: "loop",
    tracks: {
      spin: track("hero", "rotation", [key(0, [0, 0, 0], "linear"), key(8, [0, 360, 0])]),
      bob: track("hero", "position", [key(0, [0, 1.75, 0], "ease_in_out_sine"), key(4, [0, 1.95, 0], "ease_in_out_sine"), key(8, [0, 1.75, 0])]),
    },
  },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
});

export default scene;
