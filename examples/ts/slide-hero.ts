/**
 * Slide hero: a keynote-style product reveal with studio lighting, orbiting
 * gold beads, animated typography, and a smooth camera dolly-in.
 */
import { defineScene, key, mesh, text, track } from "@motion-sdk/scene";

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
    position: [0, 0.6, 9],
    target: [0, 0.2, 0],
    fov: 32,
    move: { preset: "dolly_in", start: 0, duration: 4, amount: 0.6, easing: "ease_out_cubic" },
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
    background: { linear_gradient: { from: "#f8fafc", to: "#dfe5ee", angle: 0 } },
    fog: { color: "#e6ebf2", density: 0.09 },
    reflections: "studio",
  },
  post: { bloom: 0.25, vignette: 0.15, grain: 0, chromatic_aberration: 0, tone_mapping: "neutral", msaa: 8 },
  materials: {
    body: { preset: "glossy_plastic", color: "#111827", roughness: 0.22, clearcoat: 1 },
    trim: { preset: "gold" },
    beads: { preset: "gold", roughness: 0.12 },
    floor: { preset: "matte_clay", color: "#e9edf3" },
    headline: { unlit: true, color: "#0f172a" },
    subhead: { unlit: true, color: "#475569" },
  },
  nodes: {
    product: { transform: { position: [2.1, -3, 0] } },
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
    floor: {
      transform: { position: [0, -1.4, 0], rotation: [-90, 0, 0] },
      interactive: false,
      mesh: mesh({ plane: { size: [40, 40] } }, { material: "floor", cast_shadows: false }),
    },
    title: {
      transform: { position: [-3.3, 0.45, 0] },
      text: text("Motion SDK", {
        font: "display_black",
        size: 0.55,
        align: "left",
        material: "headline",
        animate_in: { preset: "fade_up", start: 0.6, stagger: 0.04 },
      }),
    },
    subtitle: {
      transform: { position: [-3.3, -0.3, 0] },
      text: text("3D motion your agents can write", {
        font: "inter",
        size: 0.2,
        align: "left",
        max_width: 4.2,
        material: "subhead",
        animate_in: { preset: "blur_in", start: 1.4, stagger: 0.015 },
      }),
    },
  },
  timeline: {
    duration: 5,
    loop: "once",
    tracks: {
      rise: track("product", "position", [key(0, [2.1, -3, 0], "spring_gentle"), key(1.8, [2.1, 0.1, 0])]),
      turn: track("product", "rotation", [
        key(0, [0, -60, 0], { cubic_bezier: [0.16, 1, 0.3, 1] }),
        key(2.5, [0, -18, 0]),
      ]),
      title_fade: track("title", "opacity", [key(0, 0, "ease_out_expo"), key(1.2, 1)]),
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
