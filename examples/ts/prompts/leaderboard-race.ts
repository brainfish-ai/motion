/** Prompt: data / leaderboard-race. Five thin bone bars race and swap ranks on ink; the eventual winner is the only vermilion bar. Mono rank column, flush-left headline. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { grid, ink, label, rule, textMaterials, type, used } from "./_art.ts";

const names = ["Atlas", "Borealis", "Cirrus", "Delta", "Ember"];
const winner = 2;
// score at t = 0, 2, 4, 6 seconds
const scores = [[2, 5, 9, 12], [6, 7, 8, 10], [4, 6, 10, 14], [9, 9, 9, 9], [1, 4, 6, 8]];
const row = (rank: number) => 1.3 - rank * 1.15;
const x0 = -3.6;
const len = (s: number) => s * 0.72 + 0.1;
const rankAt = (s: number, k: number) => scores.map((r, i) => [i, r[k]] as const).sort((a, b) => b[1] - a[1]).findIndex(([i]) => i === s);
const nodes: Record<string, Node> = {
  tag: label("Weekly race / Points", [grid.left, grid.top, 0], "t_stone", type.label),
  index: label("Week 14", [grid.right, grid.top, 0], "t_stone", type.label, "right"),
  headline: { transform: { position: [grid.left, 3.0, 0] }, text: { content: "Cirrus takes the lead.", font: "display_black", size: 0.7, align: "left", letter_spacing: -0.035, material: "t_bone", animate_in: { preset: "fade_up", start: 4.2 } } },
  base: rule(grid.left, grid.right, 2.1, 0, "t_rule", 0.012),
};
const tracks: Record<string, Track> = {};
for (let r = 0; r < 5; r++) nodes[`rank${r}`] = label(`0${r + 1}`, [grid.left, row(r), 0], "t_stone", type.label);
const ks = [0, 2, 4, 6];
names.forEach((name, s) => {
  nodes[`row${s}`] = { transform: { position: [x0, row(rankAt(s, 0)), 0] } };
  nodes[`bar${s}`] = { parent: `row${s}`, transform: { position: [len(scores[s][0]) / 2, 0, 0], scale: [len(scores[s][0]), 1, 1] }, mesh: { geometry: { box: { size: [1, 0.42, 0.05] } }, material: s === winner ? "t_accent" : "barMat" } };
  nodes[`name${s}`] = { parent: `row${s}`, ...label(name, [-0.35, 0, 0.05], s === winner ? "t_accent" : "t_bone", 0.2, "right") };
  tracks[`rank${s}`] = track(`row${s}`, "position", ks.map((t, k) => key(t, [x0, row(rankAt(s, k)), 0], "ease_in_out_quart")));
  tracks[`len${s}`] = track(`bar${s}`, "scale", ks.map((t, k) => key(t, [len(scores[s][k]), 1, 1], "ease_in_out_quart")));
  tracks[`shift${s}`] = track(`bar${s}`, "position", ks.map((t, k) => key(t, [len(scores[s][k]) / 2, 0, 0], "ease_in_out_quart")));
});

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { solid: ink } },
  post: { grain: 0.04 },
  materials: { ...textMaterials, barMat: { color: "#d9d3c7", unlit: true } },
  nodes,
  timeline: { duration: 6, loop: "once", tracks },
}));

export default scene;
