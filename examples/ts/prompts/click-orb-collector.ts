/** Prompt: game / click-orb-collector. Nine gloss-ink spheres float in front of a bone wall and pop when clicked; one vermilion sphere is the prize. One state machine per orb. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, StateMachine, Track } from "@motion-sdk/scene";
import { accent, bone, label, post, surfaces, textMaterials, used } from "./_art.ts";

const N = 9;
const nodes: Record<string, Node> = {
  wall: { transform: { position: [0, 0, -1.3] }, mesh: mesh({ plane: { size: [80, 50] } }, { material: "wallMat" }) },
  tag: label("Collect / 09 orbs", [-5.75, 3.55, 0], "t_ink", 0.14),
  index: label("Round 01", [5.75, 3.55, 0], "t_stone", 0.14, "right"),
  headline: { transform: { position: [-5.75, 1.0, 0] }, text: { content: "Pop\nthem all.", font: "display_black", size: 0.72, align: "left", letter_spacing: -0.04, material: "t_ink" } },
  hint: label("Click an orb. Press R to reset.", [-5.75, -3.55, 0], "t_stone", 0.14),
};
const tracks: Record<string, Track> = {};
const state_machines: Record<string, StateMachine> = {};
for (let i = 0; i < N; i++) {
  const col = i % 3, row = Math.floor(i / 3);
  const p: [number, number, number] = [(col - 1) * 2.2 + 2.3, (1 - row) * 2.1, 0];
  nodes[`orb${i}`] = { interactive: true, transform: { position: p }, mesh: mesh({ sphere: { radius: 0.62 } }, { material: i === 4 ? "prize" : "orb" }) };
  tracks[`float${i}`] = track(`orb${i}`, "position", [key(0, p, "ease_in_out_sine"), key(4, [p[0], p[1] + 0.12, 0], "ease_in_out_sine"), key(8, p)]);
  state_machines[`orb${i}`] = {
    initial: "idle",
    states: {
      idle: {},
      hover: { set: [{ target: `orb${i}`, property: "scale", value: [1.1, 1.1, 1.1] }] },
      popped: { set: [{ target: `orb${i}`, property: "scale", value: [0.001, 0.001, 0.001] }, { target: `orb${i}`, property: "opacity", value: 0 }] },
    },
    transitions: [
      { from: "idle", to: "hover", trigger: { hover_enter: { node: `orb${i}` } }, easing: "spring_snappy" },
      { from: "hover", to: "idle", trigger: { hover_leave: { node: `orb${i}` } }, easing: "spring_snappy" },
      { from: "hover", to: "popped", trigger: { click: { node: `orb${i}` } }, easing: "ease_in_back", duration: 0.25 },
      { from: "popped", to: "idle", trigger: { key: { key: "r" } }, easing: "spring_snappy" },
    ],
  };
}

const scene = defineScene(used({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 0, 14], target: [0, 0, 0], fov: 30 },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.25 } },
      key: { directional: { direction: [0.2, -0.55, -0.8], color: "#fff1e2", intensity: 1.6 } },
      rim: { directional: { direction: [-0.35, -0.3, 0.88], color: "#d6e0ff", intensity: 0.8 } },
    },
  },
  environment: { background: { solid: bone }, reflections: "studio" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, wallMat: { color: "#ece7dd", roughness: 0.95, specular: 0.1, emissive: "#ece7dd", emissive_intensity: 0.7 }, orb: { color: "#1b1a17", roughness: 0.28 }, prize: { color: accent, roughness: 0.3 } },
  nodes,
  state_machines,
  timeline: { duration: 8, loop: "loop", tracks },
}));

export default scene;
