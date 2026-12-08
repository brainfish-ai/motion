/** Prompt: product / smart-speaker-launch. A speaker with a pulsing light ring and a headline. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 1.3, 7], target: [0, 1.1, 0], fov: 32, move: { preset: "arc", easing: "ease_in_out_sine" } },
  lighting: { rig: "neon_rim" },
  environment: { background: { linear_gradient: { from: "#1a0f33", to: "#05030a", angle: 180 } } },
  post: { bloom: 1.1, tone_mapping: "agx", vignette: 0.35 },
  materials: {
    fabric: { preset: "velvet", color: "#2c2f3a" },
    ring: { preset: "neon", color: "#4de2ff", emissive_intensity: 3 },
    floor: { preset: "glossy_plastic", color: "#0c0a16" },
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [30, 30] } }, { material: "floor" }), transform: { rotation: [-90, 0, 0] } },
    speaker: { transform: { position: [-2.6, 1.1, 0] }, mesh: mesh({ cylinder: { radius: 0.9, height: 2.2 } }, { material: "fabric" }) },
    top: { parent: "speaker", transform: { position: [0, 1.12, 0] }, mesh: mesh({ cylinder: { radius: 0.9, height: 0.06 } }, { material: "preset:chrome" }) },
    halo: { parent: "speaker", transform: { position: [0, 1.16, 0] }, mesh: mesh({ torus: { radius: 0.62, tube: 0.04 } }, { material: "ring" }) },
    headline: { transform: { position: [-0.6, 1.7, 0] }, text: { content: "Hear\neverything.", font: "display_black", size: 0.5, align: "left", animate_in: { preset: "fade_up" } } },
    sub: { transform: { position: [-0.6, 0.45, 0] }, text: { content: "Room-filling sound. One light ring.", font: "inter", size: 0.15, align: "left" } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      pulse: track("halo", "emissive_intensity", [key(0, 1, "ease_in_out_sine"), key(1.5, 5, "ease_in_out_sine"), key(3, 1, "ease_in_out_sine"), key(4.5, 5, "ease_in_out_sine"), key(6, 1)]),
      rise: track("speaker", "position", [key(0, [-2.6, 0.8, 0], "ease_out_back"), key(1.2, [-2.6, 1.1, 0])]),
    },
  },
});

export default scene;
