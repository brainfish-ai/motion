/** Prompt: slides / title-slide-3d-type. An opening title slide: extruded 3D title that drops in, an accent line that draws on, a subtitle and a speaker line. */
import { defineScene, key, mesh, shape, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 0.6, 12], target: [0, 0.2, 0], fov: 30 },
  lighting: { rig: "three_point" },
  environment: { background: { radial_gradient: { inner: "#24183f", outer: "#07050d" } } },
  post: { bloom: 0.5, vignette: 0.35, tone_mapping: "agx" },
  materials: {
    type: { preset: "brushed_metal", color: "#f1ecff" },
    accent: { color: "#ff5ca8", unlit: true, emissive: "#ff5ca8", emissive_intensity: 1.5 },
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#a39cc0", unlit: true },
    floor: { preset: "matte_clay", color: "#0b0814" },
  },
  nodes: {
    floor: { transform: { position: [0, -2.2, 0], rotation: [-90, 0, 0] }, mesh: mesh({ plane: { size: [60, 60] } }, { material: "floor" }) },
    title: { transform: { position: [0, 0.9, 0] }, text: { content: "Build in 3D", font: "display_black", size: 1.1, depth: 0.32, material: "type", animate_in: { preset: "drop_in", start: 0.3, stagger: 0.06 } } },
    accent: { transform: { position: [0, -0.35, 0.3] }, mesh: shape({ line: [[-3.2, 0], [3.2, 0]], stroke: 0.07, round: true, trim: [0, 0] }, { material: "accent" }) },
    subtitle: { transform: { position: [0, -1.05, 0.3] }, text: { content: "Typed scenes your agent can write", font: "inter", size: 0.36, material: "white", animate_in: { preset: "fade_up", start: 1.6 } } },
    speaker: { transform: { position: [-6.6, -3.3, 0.3] }, text: { content: "YOUR NAME  ·  DECEMBER 2026", font: "jetbrains_mono", size: 0.2, align: "left", letter_spacing: 0.15, material: "dim", animate_in: { preset: "fade_up", start: 2.2 } } },
  },
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      draw: track("accent", "trim_end", [key(1.0, 0, "ease_in_out_cubic"), key(1.9, 1)]),
      push: track("$camera", "position", [key(0, [0, 0.6, 12], "ease_out_cubic"), key(6, [0, 0.4, 10.8])]),
    },
  },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
});

export default scene;
