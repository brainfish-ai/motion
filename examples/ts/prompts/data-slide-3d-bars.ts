/** Prompt: slides / data-slide-3d-bars. A data slide: the headline and a counting takeaway in 2D on the left, 3D bars rising on the right with a callout drawn to the record bar. */
import { defineScene, key, mesh, shape, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const quarters = [
  { label: "Q1", value: 1.3 },
  { label: "Q2", value: 1.9 },
  { label: "Q3", value: 2.6 },
  { label: "Q4", value: 3.8 },
];
const nodes: Record<string, Node> = {
  title: { transform: { position: [-6.9, 3.2, 0] }, text: { content: "Usage grew every quarter", font: "inter_bold", size: 0.5, align: "left", material: "white" } },
  big: { transform: { position: [-6.9, 1.2, 0] }, text: { content: "+64%", font: "display_black", size: 1.5, align: "left", material: "accent", dynamic: { counter: { from: 0, to: 64, duration: 1.6, start: 0.6, prefix: "+", suffix: "%" } } } },
  bigLabel: { transform: { position: [-6.9, -0.1, 0] }, text: { content: "year on year, weekly active teams", font: "inter", size: 0.28, align: "left", max_width: 5.5, material: "dim" } },
  base: { transform: { position: [2.9, -2.05, 0] }, mesh: mesh({ rounded_box: { size: [7.4, 0.1, 3], radius: 0.04 } }, { material: "base" }) },
  callout: { transform: { position: [-0.8, 0, 0] }, text: { content: "record quarter", font: "jetbrains_mono", size: 0.24, align: "right", material: "accent", animate_in: { preset: "fade_up", start: 3.3 } } },
  pointer: { mesh: shape({ line: [[3.2, 2.62], [4.8, 2.62], [5.35, 1.95]], stroke: 0.035, round: true, trim: [0, 0] }, { material: "accent" }) },
};
nodes.callout.transform = { position: [3.05, 2.62, 0] };
const tracks: Record<string, Track> = {};
quarters.forEach((q, i) => {
  const x = 0.4 + i * 1.7;
  const t = 0.8 + i * 0.35;
  nodes[`bar${i}`] = { transform: { position: [x, -2, 0], scale: [1, 0.01, 1] }, mesh: mesh({ rounded_box: { size: [1.1, 1, 1.1], radius: 0.06 } }, { material: i === 3 ? "hot" : "bar" }) };
  nodes[`q${i}`] = { transform: { position: [x, -2.6, 1] }, text: { content: q.label, font: "inter_bold", size: 0.26, material: "dim" } };
  tracks[`h${i}`] = track(`bar${i}`, "scale", [key(t, [1, 0.01, 1], "ease_out_back"), key(t + 1, [1, q.value, 1])]);
  tracks[`y${i}`] = track(`bar${i}`, "position", [key(t, [x, -2, 0], "ease_out_back"), key(t + 1, [x, -2 + q.value / 2, 0])]);
});
tracks.draw = track("pointer", "trim_end", [key(2.8, 0, "ease_in_out_cubic"), key(3.6, 1)]);

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0.6, 1.2, 15], target: [0, 0.2, 0], fov: 32 },
  lighting: { rig: "studio_soft" },
  environment: { background: { linear_gradient: { from: "#0f1630", to: "#05070e", angle: 180 } } },
  post: { bloom: 0.35, vignette: 0.25, tone_mapping: "agx" },
  materials: {
    white: { color: "#ffffff", unlit: true },
    dim: { color: "#93a0c4", unlit: true },
    accent: { color: "#ffcc4d", unlit: true },
    bar: { preset: "glossy_plastic", color: "#4f7cff" },
    hot: { preset: "glossy_plastic", color: "#ffcc4d", emissive: "#ffb000", emissive_intensity: 0.3 },
    base: { preset: "matte_clay", color: "#1a2140" },
  },
  nodes,
  timeline: { duration: 6, loop: "once", tracks },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
});

export default scene;
