/**
 * Deterministic XPBD cloth simulation: a crimson flag pinned to a pole
 * rippling in gusty wind alongside a teal silk sheet draping over a brass sphere.
 */
import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Cloth simulation",
    description:
      "Deterministic XPBD cloth: a crimson flag rippling in gusty wind alongside a silk sheet draping over a brass sphere.",
  },
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 2.6, 6.2], target: [0, 1.2, 0], fov: 42 },
  lighting: { rig: "studio_soft", rig_intensity: 1, shadows: { softness: 1.2, strength: 0.8 } },
  // A soft studio cyclorama and a graded finish instead of a flat dark void.
  environment: {
    background: { radial_gradient: { inner: "#3a4458", outer: "#0e1119" } },
    fog: { color: "#141925", density: 0.04 },
    reflections: "studio",
  },
  post: { tone_mapping: "aces", exposure: 1.0, bloom: 0.2, vignette: 0.3, msaa: 4, grade: { contrast: 1.05, saturation: 1.08 } },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    floor_mat: { preset: "matte_clay", color: "#262b36", roughness: 0.85 },
    pole_mat: { preset: "brushed_metal", color: "#b8c0cc" },
    brass: { preset: "gold", color: "#d4a44a", roughness: 0.25 },
    flag_red: { preset: "velvet", color: "#d9383a", roughness: 0.75 },
    silk_teal: { preset: "velvet", color: "#2cb5a0", roughness: 0.45 },
  },
  nodes: {
    floor: {
      transform: { position: [0, 0, 0], rotation: [-90, 0, 0] },
      mesh: mesh({ plane: { size: [14, 14] } }, { material: "floor_mat", cast_shadows: false }),
    },
    pole: {
      transform: { position: [-2.3, 1.5, 0] },
      mesh: mesh({ cylinder: { radius: 0.04, height: 3 } }, { material: "pole_mat" }),
    },
    flag: {
      transform: { position: [-1.25, 2.35, 0] },
      cloth: {
        size: [2, 1.2],
        segments: [20, 12],
        preset: "flag",
        pins: [{ edge: "left_edge", node: "pole" }],
        wind: { direction: [1, 0.15, 0.35], strength: 8.5, turbulence: 0.65 },
        material: "flag_red",
      },
    },
    pedestal_sphere: {
      transform: { position: [1.4, 0.65, 0] },
      mesh: mesh({ sphere: { radius: 0.65 } }, { material: "brass" }),
      body: { type: "static", shape: { sphere: { radius: 0.65 } } },
    },
    drape: {
      transform: { position: [1.4, 1.85, 0], rotation: [-90, 0, 0] },
      cloth: {
        size: [2.2, 2.2],
        segments: [20, 20],
        preset: "silk",
        self_collide: true,
        thickness: 0.025,
        material: "silk_teal",
      },
    },
  },
  timeline: { duration: 4 },
});

export default scene;
