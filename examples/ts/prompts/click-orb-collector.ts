/** Prompt: game / click-orb-collector. Click glowing orbs to pop them; each pops with a spring, one state machine per orb. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, StateMachine, Track } from "@motion-sdk/scene";

const N = 9;
const palette = ["#ff4d8d", "#ffb02e", "#7cf5c2", "#6aa8ff", "#c08bff"] as const;
const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};
const state_machines: Record<string, StateMachine> = {};
for (let i = 0; i < N; i++) {
  const col = i % 3, row = Math.floor(i / 3);
  const p: [number, number, number] = [(col - 1) * 2.6, (row - 1) * 2.4 + 0.2, 0];
  nodes[`orb${i}`] = { interactive: true, transform: { position: p }, color: palette[i % palette.length], mesh: mesh({ sphere: { radius: 0.8 } }, { material: "orb" }) };
  tracks[`float${i}`] = track(`orb${i}`, "position", [key(0, p, "ease_in_out_sine"), key(2 + (i % 3) * 0.4, [p[0], p[1] + 0.25, 0], "ease_in_out_sine"), key(4 + (i % 3) * 0.8, p)]);
  state_machines[`orb${i}`] = {
    initial: "idle",
    states: {
      idle: {},
      hover: { set: [{ target: `orb${i}`, property: "scale", value: [1.12, 1.12, 1.12] }] },
      popped: { set: [{ target: `orb${i}`, property: "scale", value: [0.001, 0.001, 0.001] }, { target: `orb${i}`, property: "opacity", value: 0 }] },
    },
    transitions: [
      { from: "idle", to: "hover", trigger: { hover_enter: { node: `orb${i}` } }, easing: "spring_snappy" },
      { from: "hover", to: "idle", trigger: { hover_leave: { node: `orb${i}` } }, easing: "spring_bouncy" },
      { from: "hover", to: "popped", trigger: { click: { node: `orb${i}` } }, easing: "ease_in_back", duration: 0.25 },
      { from: "popped", to: "idle", trigger: { key: { key: "r" } }, easing: "spring_bouncy" },
    ],
  };
}

const scene = defineScene({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 0, 13], target: [0, 0, 0], fov: 40 },
  lighting: { rig: "neon_rim" },
  environment: { background: { radial_gradient: { inner: "#1a1030", outer: "#05030c" } } },
  post: { bloom: 0.9, tone_mapping: "agx" },
  materials: { orb: { preset: "glossy_plastic", emissive_intensity: 0.5 } },
  nodes: { ...nodes, hint: { transform: { position: [0, -4.3, 0] }, text: { content: "click an orb · press R to reset", font: "inter", size: 0.28 } } },
  state_machines,
  timeline: { duration: 8, loop: "loop", tracks },
});

export default scene;
