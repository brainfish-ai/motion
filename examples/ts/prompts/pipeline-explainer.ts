/** Prompt: motion graphics / pipeline-explainer. A three-step flow diagram (Prompt -> Scene -> Render) where each step lights up in order and a packet travels along the arrows. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const steps = [
  { id: "prompt", label: "Prompt", sub: "plain English", x: -6.4, color: "#6aa8ff" },
  { id: "scene", label: "Scene", sub: "typed TypeScript", x: 0, color: "#c08bff" },
  { id: "render", label: "Render", sub: "same frame, every time", x: 6.4, color: "#7cf5c2" },
] as const;
const nodes: Record<string, Node> = {
  title: { transform: { position: [0, 3.9, 0] }, text: { content: "How an agent ships a scene", font: "inter_bold", size: 0.55, material: "white" } },
};
const tracks: Record<string, Track> = {};
steps.forEach((s, i) => {
  const t0 = 0.4 + i * 1.3;
  nodes[`box_${s.id}`] = { transform: { position: [s.x, 0, 0], scale: [0.85, 0.85, 1] }, opacity: 0.25, mesh: { geometry: { rounded_box: { size: [4.4, 2.6, 0.2], radius: 0.1 } }, material: `m_${s.id}` } };
  nodes[`label_${s.id}`] = { parent: `box_${s.id}`, transform: { position: [0, 0.35, 0.2] }, text: { content: s.label, font: "display_black", size: 0.7, material: "ink" } };
  nodes[`sub_${s.id}`] = { parent: `box_${s.id}`, transform: { position: [0, -0.65, 0.2] }, text: { content: s.sub, font: "inter_bold", size: 0.26, material: "ink" } };
  tracks[`light_${s.id}`] = track(`box_${s.id}`, "opacity", [key(t0, 0.25, "ease_out_cubic"), key(t0 + 0.4, 1)]);
  tracks[`pop_${s.id}`] = track(`box_${s.id}`, "scale", [key(t0, [0.85, 0.85, 1], "ease_out_back"), key(t0 + 0.6, [1, 1, 1])]);
});
[-3.2, 3.2].forEach((x, i) => {
  nodes[`arrow${i}`] = { transform: { position: [x, 0, 0] }, mesh: { geometry: { cone: { radius: 0.35, height: 0.7, segments: 3 } }, material: "white" }, opacity: 0.4 };
  nodes[`arrow${i}`].transform = { position: [x, 0, 0], rotation: [0, 0, -90] };
  tracks[`arrow${i}`] = track(`arrow${i}`, "opacity", [key(1.0 + i * 1.3, 0.4, "ease_out_quad"), key(1.4 + i * 1.3, 1)]);
});
nodes.packet = { transform: { position: [-6.4, 0, 0.6] }, opacity: 0, mesh: { geometry: { sphere: { radius: 0.3 } }, material: "hot" } };
tracks.packetMove = track("packet", "position", [key(0.9, [-6.4, 0, 0.6], "ease_in_out_cubic"), key(1.9, [0, 0, 0.6], "ease_in_out_cubic"), key(2.2, [0, 0, 0.6], "ease_in_out_cubic"), key(3.2, [6.4, 0, 0.6])]);
tracks.packetShow = track("packet", "opacity", [key(0.85, 0, "linear"), key(0.95, 1, "linear"), key(3.1, 1, "linear"), key(3.3, 0)]);

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { linear_gradient: { from: "#0c1230", to: "#05060e", angle: 0 } } },
  materials: {
    white: { color: "#ffffff", unlit: true },
    ink: { color: "#0a0d1c", unlit: true },
    hot: { color: "#ff3d8b", unlit: true, emissive: "#ff3d8b", emissive_intensity: 1 },
    m_prompt: { color: "#6aa8ff", unlit: true },
    m_scene: { color: "#c08bff", unlit: true },
    m_render: { color: "#7cf5c2", unlit: true },
  },
  nodes,
  timeline: { duration: 5, loop: "once", tracks },
});

export default scene;
