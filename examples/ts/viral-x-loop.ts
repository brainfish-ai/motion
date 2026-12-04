/**
 * Viral X loop: a 6-second seamless loop with a neon torus knot, orbiting
 * chrome spheres, drifting sparkles, and centered hook typography.
 */
import { defineScene, key, mesh, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Viral X loop: neon knot",
    description:
      "A 6 second seamless loop: a neon torus knot spins inside a ring of chrome spheres while the camera arcs, sparkles drift and the hook text holds the center.",
  },
  seed: 7,
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: {
    position: [0, 1.2, 7],
    target: [0, 0, 0],
    fov: 38,
    move: { preset: "arc", amount: 1, easing: "linear" },
  },
  lighting: { rig: "neon_rim", rig_intensity: 1.1 },
  environment: {
    background: { radial_gradient: { inner: "#1a0b2e", outer: "#05030a" } },
    reflections: "night",
  },
  post: {
    bloom: 0.7,
    vignette: 0.35,
    grain: 0.04,
    chromatic_aberration: 0.15,
    tone_mapping: "agx",
    msaa: 4,
  },
  materials: {
    neon_knot: { preset: "neon", color: "#ff4fd0", emissive: "#ff2ec4", emissive_intensity: 2.6 },
    mirror: { preset: "chrome" },
    hook: { color: "#ffffff", unlit: true },
    kicker: { color: "#c9b8ff", unlit: true },
  },
  nodes: {
    hero: { transform: { position: [0, -0.8, 0], scale: [0.78, 0.78, 0.78] } },
    knot: {
      parent: "hero",
      mesh: mesh({ torus_knot: { radius: 0.8, tube: 0.24, p: 2, q: 3 } }, { material: "neon_knot" }),
    },
    orbiters: {
      parent: "hero",
      mesh: mesh(
        { sphere: { radius: 0.18 } },
        { material: "mirror", instances: { ring: { count: 24, radius: 2.2 } } },
      ),
    },
    sparkles: {
      particles: {
        preset: "sparkles",
        count: 1500,
        emitter: { sphere: { radius: 4 } },
        lifetime: 3,
        speed: 0.2,
        size: 0.025,
        colors: ["#00e5ff", "#ff2ec4", "#ffffff00"],
      },
    },
    // Copy states what the demo is (one typed scene, exported in every
    // format), so it makes no claim about who made it or how fast.
    hook_text: {
      transform: { position: [0, 1.12, 0.6] },
      text: text("One typed scene.\nEvery format.", {
        font: "space_grotesk",
        size: 0.34,
        material: "hook",
        letter_spacing: -0.01,
      }),
    },
    kicker: {
      transform: { position: [0, 1.8, 0.6] },
      text: text("MOTION SDK  /  LOOP", {
        font: "jetbrains_mono",
        size: 0.15,
        material: "kicker",
        letter_spacing: 0.28,
      }),
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      knot_spin: track("knot", "rotation", [key(0, [0, 0, 0], "linear"), key(6, [360, 720, 0])]),
      ring_spin: track("orbiters", "rotation", [key(0, [15, 0, 0], "linear"), key(6, [15, -360, 0])]),
      breathe: track("hero", "scale", [
        key(0, [1, 1, 1], "ease_in_out_sine"),
        key(3, [1.12, 1.12, 1.12], "ease_in_out_sine"),
        key(6, [1, 1, 1]),
      ]),
      glow_pulse: track("knot", "emissive_intensity", [
        key(0, 3, "spring_bouncy"),
        key(1.5, 8, "ease_in_out_sine"),
        key(6, 3),
      ]),
    },
  },
  exports: {
    x_square: {
      preset: "x_1x1",
      captions: [
        { start: 0, end: 2.5, text: "One prompt.", style: "bold_pop" },
        { start: 2.5, end: 6, text: "One TypeScript scene. Every format.", style: "bold_pop" },
      ],
    },
    x_portrait: { preset: "x_9x16", framing: "contain" },
    x_landscape: { preset: "x_16x9", framing: "cover" },
    gif: { preset: "x_gif", quality: "standard" },
    poster: { preset: "x_image", frame_time: 1.5 },
  },
});

export default scene;
