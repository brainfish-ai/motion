/** Prompt: game / memory-tiles. A 4x3 grid of face-down tiles that flip when clicked, one state machine per tile. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node, StateMachine } from "@motion-sdk/scene";

const symbols = ["#ff4d8d", "#ffb02e", "#7cf5c2", "#6aa8ff", "#c08bff", "#f4f1e8"] as const;
const pairs = [0, 3, 1, 4, 5, 2, 4, 0, 2, 5, 1, 3];
const nodes: Record<string, Node> = {};
const state_machines: Record<string, StateMachine> = {};
pairs.forEach((s, i) => {
  const col = i % 4, row = Math.floor(i / 4);
  const x = (col - 1.5) * 2.1, y = (1 - row) * 2.1;
  nodes[`tile${i}`] = { interactive: true, transform: { position: [x, y, 0], rotation: [0, 180, 0] } };
  nodes[`face${i}`] = { parent: `tile${i}`, transform: { position: [0, 0, 0.06] }, color: symbols[s], mesh: mesh({ rounded_box: { size: [1.8, 1.8, 0.1], radius: 0.05 } }, { material: "face" }) };
  nodes[`back${i}`] = { parent: `tile${i}`, transform: { position: [0, 0, -0.06] }, mesh: mesh({ rounded_box: { size: [1.8, 1.8, 0.1], radius: 0.05 } }, { material: "back" }) };
  state_machines[`tile${i}`] = {
    initial: "down",
    states: { down: { set: [{ target: `tile${i}`, property: "rotation", value: [0, 180, 0] }] }, up: { set: [{ target: `tile${i}`, property: "rotation", value: [0, 0, 0] }] } },
    transitions: [
      { from: "down", to: "up", trigger: { click: { node: `tile${i}` } }, easing: "ease_out_back", duration: 0.45 },
      { from: "up", to: "down", trigger: { click: { node: `tile${i}` } }, easing: "ease_out_back", duration: 0.45 },
      { from: "up", to: "down", trigger: { key: { key: "r" } }, easing: "ease_in_out_cubic", duration: 0.4 },
    ],
  };
});

const scene = defineScene({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 0, 12], target: [0, 0, 0], fov: 40 },
  lighting: { rig: "studio_soft" },
  environment: { background: { radial_gradient: { inner: "#1f2740", outer: "#080b14" } } },
  post: { tone_mapping: "agx" },
  materials: {
    face: { preset: "glossy_plastic" },
    back: { preset: "ceramic", color: "#2c3a63" },
  },
  nodes: { ...nodes, hint: { transform: { position: [0, -3.85, 0] }, text: { content: "click a tile · press R to flip all back", font: "inter", size: 0.28 } } },
  state_machines,
});

export default scene;
