/** Prompt: motion graphics / stat-slide. A 16:9 presentation slide with one big counting stat and a supporting line. */
import { defineScene, key, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { linear_gradient: { from: "#101936", to: "#05060e", angle: 135 } } },
  materials: {
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#8b95b8", unlit: true },
    lime: { color: "#b6f23a", unlit: true },
    rule: { color: "#b6f23a", unlit: true },
  },
  nodes: {
    eyebrow: { transform: { position: [-5.6, 3.9, 0] }, text: { content: "WHAT CHANGED", font: "jetbrains_mono", size: 0.34, align: "left", letter_spacing: 0.2, material: "dim" } },
    stat: { transform: { position: [-5.6, 0.9, 0] }, text: { content: "4.2x", font: "display_black", size: 3.6, align: "left", material: "lime", dynamic: { counter: { from: 0, to: 4.2, duration: 1.6, decimals: 1, suffix: "x" } } } },
    line: { transform: { position: [-5.6, -2.5, 0] }, text: { content: "faster to first render than hand-written scene graphs", font: "inter_bold", size: 0.5, align: "left", max_width: 12, material: "white", animate_in: { preset: "fade_up" } } },
    rule: { transform: { position: [-5.2, 3.35, 0], scale: [0.001, 1, 1] }, mesh: { geometry: { box: { size: [0.8, 0.1, 0.02] } }, material: "rule" } },
    note: { transform: { position: [-5.6, -4.3, 0] }, text: { content: "Source: your benchmark here", font: "inter", size: 0.28, align: "left", material: "dim" } },
  },
  timeline: { duration: 4, loop: "once", tracks: { rule: track("rule", "scale", [key(0.2, [0.001, 1, 1], "ease_out_expo"), key(1, [1, 1, 1])]) } },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
});

export default scene;
