/** Prompt: data / kpi-counter-wall. Three KPI cards with counting numbers on a flat dashboard layout. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const kpis: { id: string; label: string; to: number; prefix: string; suffix?: string; color: `#${string}` }[] = [
  { id: "rev", label: "Revenue", to: 128400, prefix: "$", color: "#7cf5c2" },
  { id: "users", label: "Active users", to: 48210, prefix: "", color: "#6aa8ff" },
  { id: "churn", label: "Retention", to: 94, prefix: "", suffix: "%", color: "#ffb454" },
];
const nodes: Record<string, Node> = {
  heading: { transform: { position: [0, 3.9, 0] }, text: { content: "Q4 snapshot", font: "inter_bold", size: 0.5, material: "white" } },
};
const tracks: Record<string, Track> = {};
kpis.forEach((k, i) => {
  const x = (i - 1) * 6.4;
  const t0 = 0.3 + i * 0.4;
  nodes[`card${i}`] = { transform: { position: [x, -0.2, 0], scale: [0.9, 0.9, 1] }, opacity: 0, mesh: { geometry: { rounded_box: { size: [5.6, 4.6, 0.2], radius: 0.1 } }, material: "card" } };
  nodes[`label${i}`] = { parent: `card${i}`, transform: { position: [0, 1.3, 0.2] }, text: { content: k.label, font: "inter", size: 0.34, material: "dim" } };
  nodes[`num${i}`] = { parent: `card${i}`, transform: { position: [0, -0.1, 0.2] }, text: { content: `${k.prefix}${k.to.toLocaleString("en-US")}${k.suffix ?? ""}`, font: "display_black", size: 0.72, material: `c${i}`, dynamic: { counter: { from: 0, to: k.to, duration: 1.8, prefix: k.prefix, suffix: k.suffix ?? "", separator: "," } } } };
  tracks[`in${i}`] = track(`card${i}`, "opacity", [key(t0, 0, "ease_out_cubic"), key(t0 + 0.5, 1)]);
  tracks[`pop${i}`] = track(`card${i}`, "scale", [key(t0, [0.9, 0.9, 1], "ease_out_back"), key(t0 + 0.7, [1, 1, 1])]);
});

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { linear_gradient: { from: "#0b1330", to: "#05060e", angle: 0 } } },
  materials: {
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#8a93b5", unlit: true },
    card: { color: "#141b36", unlit: true },
    c0: { color: kpis[0].color, unlit: true },
    c1: { color: kpis[1].color, unlit: true },
    c2: { color: kpis[2].color, unlit: true },
  },
  nodes,
  timeline: { duration: 4, loop: "once", tracks },
});

export default scene;
