/** Prompt: motion graphics / stat-slide. A 16:9 slide on bone: one huge ink stat that counts up, set flush left on the grid, a short vermilion rule, one supporting line and a source note. */
import { defineScene, key, track } from "@motion-sdk/scene";
import { bone, grid, label, textMaterials, type, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { solid: bone } },
  post: { grain: 0.04 },
  materials: { ...textMaterials },
  nodes: {
    eyebrow: label("What changed", [grid.left, grid.top, 0], "t_ink", type.label),
    index: label("02", [grid.right, grid.top, 0], "t_stone", type.label, "right"),
    rulePivot: { transform: { position: [grid.left, 3.6, 0], scale: [0.001, 1, 1] } },
    rule: { parent: "rulePivot", transform: { position: [0.6, 0, 0] }, mesh: { geometry: { box: { size: [1.2, 0.05, 0.01] } }, material: "t_accent" } },
    stat: { transform: { position: [grid.left - 0.2, 0.85, 0] }, text: { content: "4.2x", font: "display_black", size: 4.4, align: "left", letter_spacing: -0.05, material: "t_ink", dynamic: { counter: { from: 0, to: 4.2, duration: 1.6, decimals: 1, suffix: "x" } } } },
    line: { transform: { position: [grid.left, -2.95, 0] }, text: { content: "Faster to first render than hand-written scene graphs.", font: "inter", size: 0.42, align: "left", max_width: 8.5, material: "t_ink", animate_in: { preset: "fade_up", start: 1.2 } } },
    note: label("Source: your benchmark here", [grid.left, grid.bottom, 0], "t_stone", type.label),
  },
  timeline: { duration: 4, loop: "once", tracks: { rule: track("rulePivot", "scale", [key(0.2, [0.001, 1, 1], "ease_in_out_quart"), key(1, [1, 1, 1])]) } },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
}));

export default scene;
