/**
 * Slide hero: a keynote-style product reveal with studio lighting, orbiting
 * gold beads, animated typography, and a smooth camera dolly-in.
 */
import { defineScene, key, mesh, shape, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Slide hero: product reveal",
    description:
      "A keynote-style title slide: a glossy midnight product shape with a gold halo and orbiting gold beads rises into frame on a camera push-in while the headline fades up.",
  },
  seed: 1,
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: {
    position: [0, 1.0, 10.5],
    target: [0, 0.1, 0],
    fov: 32,
    move: { preset: "dolly_in", start: 0, duration: 5, amount: 0.25, easing: "ease_out_cubic" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 1.1,
    lights: {
      rim: {
        spot: {
          color: "#a5c8ff",
          intensity: 7,
          position: [3.5, 2.5, -3.5],
          target: [2.1, 0.2, 0],
          angle: 30,
          penumbra: 0.6,
        },
      },
      accent: {
        spot: {
          color: "#ffd18a",
          intensity: 3,
          position: [0, 4, 4],
          target: [2.1, 0, 0],
          angle: 25,
          penumbra: 0.7,
        },
      },
    },
  },
  environment: {
    background: { radial_gradient: { inner: "#f7f4ee", outer: "#d9d3c7" } },
    reflections: "studio",
  },
  post: { dof: { focus: "product", aperture: 2.8, max_blur: 0.012 }, bloom: 0.35, vignette: 0.2, grain: 0.035, chromatic_aberration: 0, tone_mapping: "neutral", msaa: 8 },
  materials: {
    body: { preset: "glossy_plastic", color: "#111827", roughness: 0.22, clearcoat: 1 },
    // Hidden floor kept from the original studio set: the playground e2e test
    // patches a texture map onto "floor", so the material and node stay.
    floor: { preset: "matte_clay", color: "#e9edf3" },
    trim: { preset: "gold" },
    beads: { preset: "gold", roughness: 0.12 },
    plinth: { preset: "ceramic", color: "#2a2f3a", roughness: 0.3, clearcoat: 0.6 },
    plinth_trim: { preset: "gold", roughness: 0.25 },
    headline: { color: "#141a24", metalness: 0.2, roughness: 0.35 },
    subhead: { unlit: true, color: "#5b6472" },
    kicker: { unlit: true, color: "#9a7b3c" },
    rule: { unlit: true, color: "#b8ad98" },
  },
  nodes: {
    product: { transform: { position: [2.9, -3, 0] } },
    floor: {
      transform: { position: [0, -1.4, 0], rotation: [-90, 0, 0] },
      visible: false,
      interactive: false,
      mesh: mesh({ plane: { size: [40, 40] } }, { material: "floor", cast_shadows: false }),
    },
    body: {
      parent: "product",
      mesh: mesh({ rounded_box: { size: [1.6, 2.4, 0.5], radius: 0.2 } }, { material: "body" }),
    },
    halo: {
      parent: "product",
      transform: { position: [0, 0.35, 0.28], rotation: [90, 0, 0] },
      mesh: mesh({ torus: { radius: 0.48, tube: 0.07 } }, { material: "trim" }),
    },
    beads: {
      parent: "product",
      transform: { rotation: [18, 0, -10] },
      mesh: mesh(
        { sphere: { radius: 0.07, segments: 24 } },
        { material: "beads", instances: { ring: { count: 16, radius: 1.2 } } },
      ),
    },
    // Rides with the product, so the slab never passes through it on the rise.
    plinth: {
      parent: "product",
      transform: { position: [0, -1.3, 0] },
      mesh: mesh({ cylinder: { radius: 1.45, height: 0.22 } }, { material: "plinth" }),
    },
    plinth_ring: {
      parent: "product",
      transform: { position: [0, -1.19, 0] },
      mesh: mesh({ torus: { radius: 1.45, tube: 0.018 } }, { material: "plinth_trim" }),
    },
    kicker: {
      transform: { position: [-4.6, 1.25, 0] },
      text: text("KEYNOTE  /  PRODUCT REVEAL", {
        font: "jetbrains_mono",
        size: 0.17,
        align: "left",
        material: "kicker",
        letter_spacing: 0.24,
      }),
    },
    rule: { transform: { position: [-4.6, 0.98, 0] }, mesh: shape({ rect: [1.1, 0.018] }, { material: "rule" }) },
    title: {
      transform: { position: [-4.6, 0.35, 0] },
      text: text("Motion SDK", {
        font: "display_black",
        size: 0.72,
        align: "left",
        material: "headline",
        depth: 0.12,
        letter_spacing: -0.03,
        animate_in: { preset: "flip_in", start: 0.5, stagger: 0.05 },
      }),
    },
    subtitle: {
      transform: { position: [-4.6, -0.45, 0] },
      text: text("3D motion your agents can write", {
        font: "inter",
        size: 0.25,
        align: "left",
        material: "subhead",
        animate_in: { preset: "blur_in", start: 1.3, stagger: 0.015 },
      }),
    },
  },
  timeline: {
    duration: 5,
    loop: "once",
    tracks: {
      rise: track("product", "position", [key(0, [2.9, -3, 0], "spring_gentle"), key(1.8, [2.9, -0.2, 0])]),
      turn: track("product", "rotation", [
        key(0, [0, -60, 0], { cubic_bezier: [0.16, 1, 0.3, 1] }),
        key(2.5, [0, -18, 0]),
      ]),
      beads_spin: track("beads", "rotation", [key(0, [18, 0, -10], "linear"), key(5, [18, 90, -10])]),
    },
  },
  exports: {
    slide: { preset: "slide_16x9", seamless_loop: false },
    poster: { preset: "slide_still", frame_time: 4.5 },
    embed: { preset: "web_embed" },
  },
});

export default scene;
