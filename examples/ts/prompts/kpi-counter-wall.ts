/** Prompt: data / kpi-counter-wall. Three numbers count up in an editorial three-column layout on bone: mono labels, huge ink figures, hairline rules, no cards. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { bone, grid, label, rule, textMaterials, type, used } from "./_art.ts";

const kpis: { label: string; to: number; prefix: string; suffix?: string; delta: string }[] = [
  { label: "Revenue", to: 128400, prefix: "$", delta: "+18% vs Q3" },
  { label: "Active users", to: 48210, prefix: "", delta: "+9% vs Q3" },
  { label: "Retention", to: 94, prefix: "", suffix: "%", delta: "+2 pts vs Q3" },
];
const colW = (grid.right - grid.left) / 3;
const nodes: Record<string, Node> = {
  tag: label("Q4 snapshot / 2026", [grid.left, grid.top, 0], "t_stone", type.label),
  index: label("04", [grid.right, grid.top, 0], "t_stone", type.label, "right"),
  dot: { transform: { position: [grid.left - 0.25, grid.top, 0] }, mesh: { geometry: { sphere: { radius: 0.06 } }, material: "t_accent" } },
  headline: { transform: { position: [grid.left, 2.55, 0] }, text: { content: "Every number moved\nthe right way.", font: "display_black", size: 0.78, align: "left", letter_spacing: -0.035, material: "t_ink", animate_in: { preset: "fade_up", start: 0.2, stagger: 0.12 } } },
  top: rule(grid.left, grid.right, 0.4, 0, "t_ink", 0.014),
};
const tracks: Record<string, Track> = {};
kpis.forEach((k, i) => {
  const x = grid.left + i * colW;
  const t0 = 0.6 + i * 0.25;
  nodes[`col${i}`] = { transform: { position: [0, -0.3, 0] }, opacity: 0 };
  nodes[`label${i}`] = { parent: `col${i}`, ...label(`0${i + 1} / ${k.label}`, [x, 0.1, 0], "t_stone", type.label) };
  nodes[`num${i}`] = { parent: `col${i}`, transform: { position: [x - 0.04, -1.25, 0] }, text: { content: `${k.prefix}${k.to.toLocaleString("en-US")}${k.suffix ?? ""}`, font: "display_black", size: 0.7, align: "left", letter_spacing: -0.04, material: i === 2 ? "t_accent" : "t_ink", dynamic: { counter: { from: 0, to: k.to, duration: 1.8, prefix: k.prefix, suffix: k.suffix ?? "", separator: "," } } } };
  nodes[`delta${i}`] = { parent: `col${i}`, transform: { position: [x, -2.4, 0] }, text: { content: k.delta, font: "inter", size: type.body * 0.8, align: "left", material: "t_stone" } };
  if (i > 0) nodes[`sep${i}`] = { transform: { position: [x - 0.3, -1.3, 0] }, mesh: { geometry: { box: { size: [0.012, 3.2, 0.001] } }, material: "t_rule" } };
  tracks[`in${i}`] = track(`col${i}`, "opacity", [key(t0, 0, "ease_out_quart"), key(t0 + 0.6, 1)]);
  tracks[`up${i}`] = track(`col${i}`, "position", [key(t0, [0, -0.3, 0], "ease_out_quart"), key(t0 + 0.8, [0, 0, 0])]);
});

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { solid: bone } },
  post: { grain: 0.04 },
  materials: { ...textMaterials, t_rule: { color: "#c9c3b7", unlit: true } },
  nodes,
  timeline: { duration: 4, loop: "once", tracks },
}));

export default scene;
