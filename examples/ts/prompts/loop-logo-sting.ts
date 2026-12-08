/** Prompt: motion graphics / loop-logo-sting. A seamless 1:1 loop: a chrome mark spinning in a ring of sparkles with a caption. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0.4, 10], target: [0, 0, 0], fov: 34 },
  lighting: { rig: "neon_rim" },
  environment: { background: { radial_gradient: { inner: "#2a1650", outer: "#07040f" } } },
  post: { bloom: 1, tone_mapping: "agx", vignette: 0.3 },
  materials: { ring: { preset: "neon", color: "#ff2ec4", emissive_intensity: 2.5 } },
  nodes: {
    mark: { transform: { position: [0, 0, 0] }, mesh: mesh({ torus_knot: { radius: 0.9, tube: 0.3 } }, { material: "preset:chrome" }) },
    halo: { transform: { position: [0, 0, 0], rotation: [75, 0, 0] }, mesh: mesh({ torus: { radius: 2.2, tube: 0.03 } }, { material: "ring" }) },
    glitter: { transform: { position: [0, 0, 0] }, particles: { preset: "sparkles", count: 220, lifetime: 3, size: 0.04, glow: 4, emitter: { sphere: { radius: 2.6 } }, speed: 0.15 } },
    caption: { transform: { position: [0, -2.6, 0] }, text: { content: "built by an agent", font: "space_grotesk", size: 0.28 } },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      spin: track("mark", "rotation", [key(0, [0, 0, 0], "linear"), key(6, [0, 360, 0])]),
      tilt: track("halo", "rotation", [key(0, [75, 0, 0], "linear"), key(6, [75, 0, 360])]),
      breathe: track("mark", "scale", [key(0, [1, 1, 1], "ease_in_out_sine"), key(3, [1.12, 1.12, 1.12], "ease_in_out_sine"), key(6, [1, 1, 1])]),
    },
  },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
});

export default scene;
