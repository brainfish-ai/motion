/** Prompt: game / memory-tiles. A 4x3 grid of ink tiles on ink that flip to bone faces with big numerals (one vermilion pair) when clicked, one state machine per tile. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node, StateMachine } from "@motion-sdk/scene";
import { ink, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const pairs = [0, 3, 1, 4, 5, 2, 4, 0, 2, 5, 1, 3];
const nodes: Record<string, Node> = {};
const state_machines: Record<string, StateMachine> = {};
pairs.forEach((s, i) => {
  const col = i % 4, row = Math.floor(i / 4);
  const x = (col - 1.5) * 2.05 + 2.4, y = (1 - row) * 2.05 - 0.2;
  const open = s === 0 || i === 5 || i === 9;
  nodes[`tile${i}`] = { interactive: true, transform: { position: [x, y, 0], rotation: [0, open ? 0 : 180, 0] } };
  nodes[`face${i}`] = { parent: `tile${i}`, transform: { position: [0, 0, 0.06] }, mesh: mesh({ rounded_box: { size: [1.8, 1.8, 0.1], radius: 0.03 } }, { material: s === 0 ? "s_accent" : "face" }) };
  nodes[`num${i}`] = { parent: `tile${i}`, transform: { position: [-0.72, 0.12, 0.12] }, text: { content: `0${s + 1}`, font: "display_black", size: 0.62, align: "left", letter_spacing: -0.04, material: s === 0 ? "t_bone" : "t_ink" } };
  nodes[`pip${i}`] = { parent: `tile${i}`, ...label(`Pair ${s + 1}`, [-0.7, -0.68, 0.12], s === 0 ? "t_bone" : "t_stone", 0.1) };
  nodes[`back${i}`] = { parent: `tile${i}`, transform: { position: [0, 0, -0.06] }, mesh: mesh({ rounded_box: { size: [1.8, 1.8, 0.1], radius: 0.03 } }, { material: "back" }) };
  state_machines[`tile${i}`] = {
    initial: open ? "up" : "down",
    states: { down: { set: [{ target: `tile${i}`, property: "rotation", value: [0, 180, 0] }] }, up: { set: [{ target: `tile${i}`, property: "rotation", value: [0, 0, 0] }] } },
    transitions: [
      { from: "down", to: "up", trigger: { click: { node: `tile${i}` } }, easing: "ease_out_back", duration: 0.45 },
      { from: "up", to: "down", trigger: { click: { node: `tile${i}` } }, easing: "ease_out_back", duration: 0.45 },
      { from: "up", to: "down", trigger: { key: { key: "r" } }, easing: "ease_in_out_quart", duration: 0.4 },
    ],
  };
});

const scene = defineScene(used({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 0, 15], target: [0, 0, 0], fov: 30 },
  lighting: light(1),
  environment: { background: { solid: ink }, reflections: "studio" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, face: { color: "#ece7dd", roughness: 0.6 }, back: { color: "#26241f", roughness: 0.5 } },
  nodes: {
    ...nodes,
    tag: label("Memory / 06 pairs", [-6.3, 3.6, 0], "t_stone", 0.15),
    headline: { transform: { position: [-6.3, 2.1, 0] }, text: { content: "Find\nthe pairs.", font: "display_black", size: 0.72, align: "left", letter_spacing: -0.04, material: "t_bone" } },
    hint: label("Click a tile. Press R to reset.", [-6.3, -3.6, 0], "t_stone", 0.15),
  },
  state_machines,
}));

export default scene;
