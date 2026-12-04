/**
 * Wind-driven flag dynamics: a high-resolution main banner and a lighter silk
 * pennant pinned to twin flagpoles, driven by quadratic aerodynamic drag,
 * gusty crosswind turbulence, and Long-Range Attachment (LRA) inextensibility.
 */
import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Flag wind dynamics",
    description:
      "High-resolution XPBD flags rippling in gusty golden-hour crosswinds with quadratic aerodynamic drag and LRA inextensibility.",
  },
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: {
    position: [1.4, 3.1, 7.6],
    target: [0.6, 2.7, 0],
    fov: 40,
  },
  lighting: { rig: "golden_hour", rig_intensity: 1.15, shadows: { softness: 0.8, strength: 0.8 } },
  // A golden-hour sky behind the flags instead of a black void.
  environment: {
    background: {
      sky: {
        zenith: "#27406e", horizon: "#f3b071", ground: "#3a3330", haze: 0.5,
        sun: { azimuth: 250, elevation: 9, color: "#ffc58a", intensity: 1.1, glow: 0.9, size: 1.2 },
        clouds: { coverage: 0.3, layers: 2, color: "#ffd7b0", shade: "#6a5a70", underlight: "#ffa565" },
      },
    },
    fog: { color: "#d9a27a", density: 0.02 },
    reflections: "sunset",
  },
  post: { tone_mapping: "aces", exposure: 0.95, bloom: 0.2, vignette: 0.25, msaa: 4 },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  materials: {
    plaza: { preset: "matte_clay", color: "#6b5844", roughness: 1, surface: { pattern: "noise", color: "#4e4032", scale: 2, contrast: 0.4 } },
    plinth: { preset: "matte_clay", color: "#4a515e", roughness: 0.78 },
    steel: { preset: "brushed_metal", color: "#cfd6e0", roughness: 0.3 },
    brass: { preset: "gold", color: "#e0b354", roughness: 0.22 },
    banner_crimson: { preset: "velvet", color: "#d6323a", roughness: 0.68 },
    pennant_gold: { preset: "velvet", color: "#f0b429", roughness: 0.5 },
  },
  nodes: {
    ground: {
      transform: { position: [0, 0, 0], rotation: [-90, 0, 0] },
      mesh: mesh({ plane: { size: [24, 24] } }, { material: "plaza", cast_shadows: false }),
    },
    plinth_main: {
      transform: { position: [-1.4, 0.25, 0] },
      mesh: mesh({ cylinder: { radius: 0.55, height: 0.5 } }, { material: "plinth" }),
      body: { type: "static" },
    },
    pole_main: {
      transform: { position: [-1.4, 2.5, 0] },
      mesh: mesh({ cylinder: { radius: 0.045, height: 4.5 } }, { material: "steel" }),
      body: { type: "static" },
    },
    finial_main: {
      transform: { position: [-1.4, 4.82, 0] },
      mesh: mesh({ sphere: { radius: 0.1 } }, { material: "brass" }),
    },
    main_flag: {
      transform: { position: [0.15, 3.85, 0] },
      cloth: {
        size: [3.0, 1.7],
        segments: [32, 18],
        preset: "flag",
        substeps: 10,
        drag: 0.95,
        pins: [{ edge: "left_edge", node: "pole_main" }],
        wind: { direction: [1.0, 0.12, 0.32], strength: 11.5, turbulence: 0.8 },
        self_collide: false,
        material: "banner_crimson",
      },
    },
    plinth_side: {
      transform: { position: [-3.2, 0.2, -1.6] },
      mesh: mesh({ cylinder: { radius: 0.42, height: 0.4 } }, { material: "plinth" }),
      body: { type: "static" },
    },
    pole_side: {
      transform: { position: [-3.2, 2.0, -1.6] },
      mesh: mesh({ cylinder: { radius: 0.036, height: 3.6 } }, { material: "steel" }),
      body: { type: "static" },
    },
    finial_side: {
      transform: { position: [-3.2, 3.87, -1.6] },
      mesh: mesh({ sphere: { radius: 0.08 } }, { material: "brass" }),
    },
    silk_pennant: {
      transform: { position: [-2.05, 3.25, -1.6] },
      cloth: {
        size: [2.2, 0.95],
        segments: [26, 12],
        preset: "silk",
        substeps: 10,
        drag: 1.15,
        pins: [{ edge: "left_edge", node: "pole_side" }],
        wind: { direction: [1.0, 0.18, 0.4], strength: 12.5, turbulence: 0.95 },
        material: "pennant_gold",
      },
    },
  },
  timeline: { duration: 6 },
});

export default scene;
