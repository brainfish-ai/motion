/** Prompt: motion graphics / kinetic-title-card. A 4:5 kinetic-type card on bone: a mono kicker, two display lines set flush left with the last word in vermilion, a hairline that draws, then a long hold. */
import { defineScene, key, track } from "@motion-sdk/scene";
import { bone, textMaterials, used } from "./_art.ts";

const L = -4.2; // 4:5 frame, ortho_height 12: x runs from -4.8 to 4.8, 6 percent margin
const scene = defineScene(used({
  canvas: { width: 1080, height: 1350, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 12, position: [0, 0, 10] },
  environment: { background: { solid: bone } },
  post: { grain: 0.04 },
  materials: { ...textMaterials },
  nodes: {
    kicker: { transform: { position: [L, 5.0, 0] }, text: { content: "NEW FROM THE LAB", font: "jetbrains_mono", size: 0.26, align: "left", letter_spacing: 0.14, material: "t_ink", animate_in: { preset: "typewriter", start: 0.1 } } },
    index: { transform: { position: [-L, 5.0, 0] }, text: { content: "01 / 03", font: "jetbrains_mono", size: 0.26, align: "right", letter_spacing: 0.14, material: "t_stone" } },
    line1: { transform: { position: [L - 0.08, 1.6, 0] }, text: { content: "Make it", font: "display_black", size: 1.6, align: "left", letter_spacing: -0.045, material: "t_ink", animate_in: { preset: "split_flip", start: 0.5, stagger: 0.04 } } },
    line2: { transform: { position: [L - 0.1, -0.55, 0] }, text: { content: "move.", font: "display_black", size: 2.05, align: "left", letter_spacing: -0.05, material: "t_accent", animate_in: { preset: "fade_up", start: 1.0, stagger: 0.06 } } },
    rulePivot: { transform: { position: [L, -2.7, 0], scale: [0.001, 1, 1] } },
    rule: { parent: "rulePivot", transform: { position: [4.2, 0, 0] }, mesh: { geometry: { box: { size: [8.4, 0.025, 0.01] } }, material: "t_ink" } },
    foot: { transform: { position: [L, -3.3, 0] }, text: { content: "Typed scenes, rendered by Rust.", font: "inter", size: 0.34, align: "left", material: "t_stone", animate_in: { preset: "fade_up", start: 1.9 } } },
    stamp: { transform: { position: [L, -5.0, 0] }, text: { content: "MOTION SDK", font: "jetbrains_mono", size: 0.22, align: "left", letter_spacing: 0.14, material: "t_stone" } },
  },
  timeline: { duration: 4, loop: "once", tracks: { rule: track("rulePivot", "scale", [key(1.5, [0.001, 1, 1], "ease_in_out_quart"), key(2.3, [1, 1, 1])]) } },
  exports: { x: { preset: "x_portrait", seamless_loop: false } },
}));

export default scene;
