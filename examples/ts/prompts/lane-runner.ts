/** Prompt: game / lane-runner. A three-lane runner on an ink road: arrow keys switch lanes, bone blocks stream toward a vermilion player, hairline lane rules, no effects. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { ink, light, post, surfaces, textMaterials, used } from "./_art.ts";

const lanes = [-2.2, 0, 2.2] as const;
const nodes: Record<string, Node> = {
  road: { mesh: mesh({ plane: { size: [60, 160] } }, { material: "s_floor" }), transform: { position: [0, 0, -40], rotation: [-90, 0, 0] } },
  player: { transform: { position: [0, 0.5, 4] }, mesh: mesh({ rounded_box: { size: [1, 1, 1.4], radius: 0.18 } }, { material: "s_accent" }) },
};
nodes.stripe3 = { mesh: mesh({ plane: { size: [0.03, 160] } }, { material: "t_stone" }), transform: { position: [lanes[2] + 1.1, 0.01, -40], rotation: [-90, 0, 0] } };
lanes.forEach((x, i) => {
  nodes[`stripe${i}`] = { mesh: mesh({ plane: { size: [0.03, 160] } }, { material: "t_stone" }), transform: { position: [x - 1.1, 0.01, -40], rotation: [-90, 0, 0] } };
});
// Crates ride a looping path toward the camera in each lane at different speeds and offsets.
const paths: Record<string, { polyline: { points: [number, number, number][]; closed: boolean } }> = {};
lanes.forEach((x, i) => {
  paths[`lane${i}`] = { polyline: { points: [[x, 0.6, -60], [x, 0.6, 12]], closed: false } };
  nodes[`crates${i}`] = {
    mesh: mesh({ box: { size: [1.2, 1.2, 1.2] } }, {
      material: "block",
      instances: { path: { path: `lane${i}`, count: 3, speed: 9 + i * 2, spread: 0 } },
    }),
  };
});

const scene = defineScene(used({
  canvas: { width: 1280, height: 720, fps: 30 },
  camera: { position: [0, 4.6, 11.5], target: [0, 0.6, -4], fov: 38 },
  lighting: light(1),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.035, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, block: { color: "#d9d3c7", roughness: 0.8, specular: 0.2 } },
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
}));

export default scene;
