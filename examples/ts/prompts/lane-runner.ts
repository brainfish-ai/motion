/** Prompt: game / lane-runner. A three-lane runner: arrow keys switch lanes, crates stream toward you, one loops forever. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const lanes = [-2.2, 0, 2.2] as const;
const nodes: Record<string, Node> = {
  road: { mesh: mesh({ plane: { size: [9, 120] } }, { material: "road" }), transform: { position: [0, 0, -40], rotation: [-90, 0, 0] } },
  player: { transform: { position: [0, 0.5, 4] }, mesh: mesh({ rounded_box: { size: [1, 1, 1.4], radius: 0.18 } }, { material: "hero" }), color: "#39e6a6" },
  trail: { parent: "player", transform: { position: [0, 0, 1] }, particles: { preset: "sparks", count: 80, lifetime: 0.6, speed: 2, direction: [0, 0.2, 1], spread: 20, size: 0.05, glow: 3, colors: ["#39e6a6", "#39e6a600"] } },
};
lanes.forEach((x, i) => {
  nodes[`stripe${i}`] = { mesh: mesh({ plane: { size: [0.08, 120] } }, { material: "stripe" }), transform: { position: [x + 1.1, 0.01, -40], rotation: [-90, 0, 0] } };
});
// Crates ride a looping path toward the camera in each lane at different speeds and offsets.
const paths: Record<string, { polyline: { points: [number, number, number][]; closed: boolean } }> = {};
lanes.forEach((x, i) => {
  paths[`lane${i}`] = { polyline: { points: [[x, 0.6, -60], [x, 0.6, 12]], closed: false } };
  nodes[`crates${i}`] = {
    mesh: mesh({ box: { size: [1.3, 1.2, 1.3] } }, {
      material: "crate",
      instances: { path: { path: `lane${i}`, count: 3, speed: 9 + i * 2, spread: 0 } },
    }),
  };
});

const scene = defineScene({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 5.5, 11], target: [0, 0.5, -4], fov: 50 },
  lighting: { rig: "golden_hour" },
  environment: { background: { sky: {} }, fog: { density: 0.015 } },
  post: { tone_mapping: "agx", bloom: 0.4 },
  materials: {
    road: { preset: "matte_clay", color: "#2a2d36" },
    stripe: { color: "#f3f1e8", unlit: true },
    hero: { preset: "glossy_plastic", color: "#39e6a6" },
    crate: { preset: "matte_clay", color: "#d9822b" },
  },
  paths,
  nodes,
  state_machines: {
    runner: {
      initial: "mid",
      states: {
        left: { set: [{ target: "player", property: "position", value: [lanes[0], 0.5, 4] }] },
        mid: { set: [{ target: "player", property: "position", value: [lanes[1], 0.5, 4] }] },
        right: { set: [{ target: "player", property: "position", value: [lanes[2], 0.5, 4] }] },
      },
      transitions: [
        { from: "mid", to: "left", trigger: { key: { key: "ArrowLeft" } }, easing: "spring_snappy", duration: 0.25 },
        { from: "right", to: "mid", trigger: { key: { key: "ArrowLeft" } }, easing: "spring_snappy", duration: 0.25 },
        { from: "mid", to: "right", trigger: { key: { key: "ArrowRight" } }, easing: "spring_snappy", duration: 0.25 },
        { from: "left", to: "mid", trigger: { key: { key: "ArrowRight" } }, easing: "spring_snappy", duration: 0.25 },
      ],
    },
  },
  timeline: { duration: 8, loop: "loop" },
});

export default scene;
