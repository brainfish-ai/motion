/** Prompt: motion graphics / pipeline-explainer. A three-step flow (Prompt, Scene, Render) as an editorial three-column layout on ink: mono indexes, display labels, hairlines; a vermilion dot travels the baseline and each step turns on as it arrives. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { grid, ink, label, rule, textMaterials, type, used } from "./_art.ts";

const steps = [
  { id: "prompt", label: "Prompt", sub: "Plain English in." },
  { id: "scene", label: "Scene", sub: "Typed TypeScript." },
  { id: "render", label: "Render", sub: "Same frame, every time." },
] as const;
const colW = (grid.right - grid.left) / 3;
const baseY = -1.0;
const nodes: Record<string, Node> = {
  tag: label("Pipeline / 03 steps", [grid.left, grid.top, 0], "t_stone", type.label),
  index: label("Motion SDK", [grid.right, grid.top, 0], "t_stone", type.label, "right"),
  headline: { transform: { position: [grid.left, 2.35, 0] }, text: { content: "How an agent\nships a scene.", font: "display_black", size: 0.9, align: "left", letter_spacing: -0.035, material: "t_bone", animate_in: { preset: "fade_up", start: 0.1, stagger: 0.1 } } },
  base: rule(grid.left, grid.right, baseY, 0, "t_rule", 0.014),
  dot: { transform: { position: [grid.left, baseY, 0.05] }, opacity: 0, mesh: { geometry: { sphere: { radius: 0.11 } }, material: "t_accent" } },
};
const tracks: Record<string, Track> = {};
steps.forEach((s, i) => {
  const x = grid.left + i * colW;
  const t0 = 0.9 + i * 1.2;
  nodes[`tick_${s.id}`] = { transform: { position: [x + 0.006, baseY + 0.18, 0] }, mesh: { geometry: { box: { size: [0.014, 0.36, 0.01] } }, material: "t_stone" } };
  nodes[`step_${s.id}`] = { transform: { position: [0, 0, 0] }, opacity: 0.28 };
  nodes[`num_${s.id}`] = { parent: `step_${s.id}`, ...label(`0${i + 1}`, [x, baseY - 0.55, 0], "t_accent", type.label) };
  nodes[`label_${s.id}`] = { parent: `step_${s.id}`, transform: { position: [x - 0.04, baseY - 1.6, 0] }, text: { content: s.label, font: "display_black", size: 1.0, align: "left", letter_spacing: -0.04, material: "t_bone" } };
  nodes[`sub_${s.id}`] = { parent: `step_${s.id}`, transform: { position: [x, baseY - 2.75, 0] }, text: { content: s.sub, font: "inter", size: type.body, align: "left", material: "t_stone" } };
  tracks[`on_${s.id}`] = track(`step_${s.id}`, "opacity", [key(t0, 0.28, "ease_out_quart"), key(t0 + 0.5, 1)]);
});
tracks.dotMove = track("dot", "position", [
  key(0.6, [grid.left, baseY, 0.05], "ease_in_out_quart"),
  key(0.9, [grid.left, baseY, 0.05], "ease_in_out_quart"),
  key(2.1, [grid.left + colW, baseY, 0.05], "ease_in_out_quart"),
  key(3.3, [grid.left + 2 * colW, baseY, 0.05], "ease_in_out_quart"),
  key(4.4, [grid.right, baseY, 0.05]),
]);
tracks.dotShow = track("dot", "opacity", [key(0.5, 0, "linear"), key(0.7, 1)]);

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { solid: ink } },
  post: { grain: 0.04 },
  materials: { ...textMaterials },
  nodes,
  timeline: { duration: 5, loop: "once", tracks },
}));

export default scene;
