/**
 * Interactive CTA orb: a glass orb with a declarative state machine —
 * breathes while idle, springs up on hover, bursts confetti on click, and
 * drifts as the page scrolls.
 */
import { defineScene, key, mesh, text, track } from "@motion-sdk/scene";

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Interactive CTA orb",
    description:
      "A glass orb CTA: it breathes while idle, springs up on hover, bursts confetti on click, and drifts as the page scrolls.",
  },
  seed: 42,
  canvas: { width: 1200, height: 800, fps: 60 },
  camera: { position: [0, 0, 5.5], target: [0, 0, 0], fov: 35 },
  lighting: { rig: "studio_soft" },
  environment: { background: "transparent", reflections: "studio" },
  post: { bloom: 0.6, vignette: 0, grain: 0, chromatic_aberration: 0, tone_mapping: "neutral", msaa: 4 },
  materials: {
    orb_glass: { preset: "glass", color: "#c7d2fe", iridescence: 0.4 },
    core_glow: { preset: "neon", color: "#6366f1", emissive: "#818cf8", emissive_intensity: 2 },
  },
  nodes: {
    cta: {},
    orb: {
      parent: "cta",
      mesh: mesh({ sphere: { radius: 1, segments: 96 } }, { material: "orb_glass" }),
    },
    core: {
      parent: "orb",
      interactive: false,
      mesh: mesh({ icosahedron: { radius: 0.45, detail: 1 } }, { material: "core_glow" }),
    },
    label: {
      parent: "cta",
      interactive: false,
      transform: { position: [0, -1.3, 0] },
      text: text("Start building", { font: "inter_bold", size: 0.22 }),
    },
    confetti: {
      parent: "cta",
      opacity: 0,
      particles: {
        preset: "confetti",
        count: 400,
        emitter: "point",
        lifetime: 1.2,
        speed: 3,
        gravity: [0, -4, 0],
      },
    },
  },
  timeline: { duration: 4, loop: "loop", autoplay: true, tracks: {} },
  clips: {
    breathe: {
      duration: 3,
      loop: "loop",
      tracks: {
        orb_breathe: track("orb", "scale", [
          key(0, [1, 1, 1], "ease_in_out_sine"),
          key(1.5, [1.04, 1.04, 1.04], "ease_in_out_sine"),
          key(3, [1, 1, 1]),
        ]),
        core_spin: track("core", "rotation", [key(0, [0, 0, 0], "linear"), key(3, [0, 360, 0])]),
      },
    },
    burst: {
      duration: 1.2,
      loop: "once",
      tracks: {
        orb_squash: track("orb", "scale", [
          key(0, [1.15, 1.15, 1.15], "ease_out_quad"),
          key(0.1, [0.9, 0.9, 0.9], "spring_bouncy"),
          key(1.2, [1, 1, 1]),
        ]),
        confetti_on: track("confetti", "opacity", [key(0, 1, "ease_in_quad"), key(1.2, 0)]),
      },
    },
    scroll_drift: {
      duration: 1,
      loop: "once",
      tracks: {
        cta_rise: track("cta", "position", [key(0, [0, -0.2, 0], "linear"), key(1, [0, 0.2, 0])]),
        cta_turn: track("cta", "rotation", [key(0, [0, -25, 0], "linear"), key(1, [0, 25, 0])]),
      },
    },
  },
  state_machines: {
    cta: {
      initial: "idle",
      states: {
        idle: { clip: "breathe" },
        hover: {
          clip: "breathe",
          set: [
            { target: "cta", property: "scale", value: [1.12, 1.12, 1.12] },
            { target: "core", property: "emissive_intensity", value: 6 },
          ],
        },
        pressed: {
          clip: "burst",
          set: [{ target: "core", property: "color", value: "#f472b6" }],
        },
      },
      transitions: [
        { from: "idle", to: "hover", trigger: { hover_enter: { node: "orb" } }, easing: "spring_snappy" },
        { from: "hover", to: "idle", trigger: { hover_leave: { node: "orb" } }, duration: 0.5, easing: "spring_gentle" },
        { from: "hover", to: "pressed", trigger: { click: { node: "orb" } }, duration: 0.08, easing: "ease_out_cubic" },
        { from: "pressed", to: "hover", trigger: "clip_end" },
        { from: "*", to: "idle", trigger: { key: { key: "Escape" } } },
      ],
    },
    scroll: {
      initial: "tracking",
      states: {
        tracking: { clip: "scroll_drift", scrub: "scroll" },
      },
      transitions: [],
    },
  },
  exports: {
    embed: { preset: "web_embed", width: 1200, height: 800 },
    preview: { preset: "x_16x9", duration: 4, seamless_loop: false },
  },
});

export default scene;
