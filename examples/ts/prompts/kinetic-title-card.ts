/** Prompt: motion graphics / kinetic-title-card. A flat kinetic-type card: three lines enter with different text presets, then hold. */
import { defineScene, key, track } from "@motion-sdk/scene";

const scene = defineScene({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 12, position: [0, 0, 10] },
  environment: { background: { linear_gradient: { from: "#1a0b3a", to: "#07040f", angle: 160 } } },
  materials: {
    white: { color: "#ffffff", unlit: true },
    hot: { color: "#ff3d8b", unlit: true },
    cool: { color: "#5ce1ff", unlit: true },
    bar: { color: "#ffffff", unlit: true },
  },
  nodes: {
    kicker: { transform: { position: [0, 3.6, 0] }, text: { content: "NEW FROM THE LAB", font: "jetbrains_mono", size: 0.42, letter_spacing: 0.2, material: "cool", animate_in: { preset: "typewriter" } } },
    line1: { transform: { position: [0, 1.4, 0] }, text: { content: "Make it", font: "display_black", size: 1.4, material: "white", animate_in: { preset: "split_flip" } } },
    line2: { transform: { position: [0, -0.8, 0] }, text: { content: "move.", font: "display_black", size: 1.9, material: "hot", animate_in: { preset: "pop_in" } } },
    rule: { transform: { position: [0, -3.2, 0], scale: [0.001, 1, 1] }, mesh: { geometry: { box: { size: [8, 0.08, 0.02] } }, material: "bar" } },
    foot: { transform: { position: [0, -4.4, 0] }, text: { content: "typed scenes · rendered by Rust", font: "inter", size: 0.4, material: "white", animate_in: { preset: "fade_up" } } },
  },
  timeline: { duration: 4, loop: "once", tracks: { rule: track("rule", "scale", [key(1.4, [0.001, 1, 1], "ease_out_expo"), key(2.2, [1, 1, 1])]) } },
  exports: { x: { preset: "x_portrait", seamless_loop: false } },
});

export default scene;
