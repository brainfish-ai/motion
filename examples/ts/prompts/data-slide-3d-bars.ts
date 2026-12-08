/** Prompt: slides / data-slide-3d-bars. A data slide on bone paper: a flush-left headline and big ink number, four matte bars standing on the floor with shadows, the record bar in vermilion with a hairline callout. */
import { defineScene, key, mesh, shape, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { bone, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const L = -5.9;
const quarters = [
  { label: "Q1", value: 1.3 },
  { label: "Q2", value: 1.9 },
  { label: "Q3", value: 2.6 },
  { label: "Q4", value: 3.8 },
];
const floorY = -1.9;
const nodes: Record<string, Node> = {
  floor: { transform: { position: [0, floorY, 0], rotation: [-90, 0, 0] }, mesh: mesh({ plane: { size: [80, 80] } }, { material: "paper" }) },
  eyebrow: label("Usage / 2026", [L, 3.05, 0], "t_ink", 0.15),
  index: label("04", [5.9, 3.05, 0], "t_stone", 0.15, "right"),
  title: { transform: { position: [L, 2.25, 0] }, text: { content: "Usage grew every quarter.", font: "inter_bold", size: 0.36, align: "left", letter_spacing: -0.02, material: "t_ink" } },
  big: { transform: { position: [L, 0.55, 0] }, text: { content: "+64%", font: "display_black", size: 1.7, align: "left", letter_spacing: -0.04, material: "t_ink", dynamic: { counter: { from: 0, to: 64, duration: 1.6, start: 0.5, prefix: "+", suffix: "%" } } } },
  bigLabel: label("Weekly active teams, year on year", [L, -0.75, 0], "t_stone", 0.14),
  callout: label("Record quarter", [4.9, 2.75, 0], "t_accent", 0.14, "right"),
  pointer: { mesh: shape({ line: [[4.9, 2.55], [4.9, 2.05]], stroke: 0.014, trim: [0, 0] }, { material: "t_ink" }) },
};
const tracks: Record<string, Track> = {};
quarters.forEach((q, i) => {
  const x = 0.85 + i * 1.35;
  const t = 0.7 + i * 0.22;
  nodes[`bar${i}`] = { transform: { position: [x, floorY, 0], scale: [1, 0.001, 1] }, mesh: mesh({ box: { size: [0.9, 1, 0.9] } }, { material: i === 3 ? "s_accent" : "barMat" }) };
  nodes[`q${i}`] = { ...label(q.label, [x, floorY + 0.01, 0.95], "t_ink", 0.16, "center"), transform: { position: [x, floorY + 0.01, 0.95], rotation: [-90, 0, 0] } };
  tracks[`h${i}`] = track(`bar${i}`, "scale", [key(t, [1, 0.001, 1], "ease_out_expo"), key(t + 1.1, [1, q.value, 1])]);
  tracks[`y${i}`] = track(`bar${i}`, "position", [key(t, [x, floorY, 0], "ease_out_expo"), key(t + 1.1, [x, floorY + q.value / 2, 0])]);
});
tracks.draw = track("pointer", "trim_end", [key(2.4, 0, "ease_in_out_quart"), key(3.1, 1)]);
tracks.callIn = track("callout", "opacity", [key(2.9, 0, "linear"), key(3.3, 1)]);
nodes.callout.opacity = 0;

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0.4, 1.6, 15], target: [0, 0.3, 0], fov: 28 },
  lighting: light(1.5),
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.025, scatter: 0 }, reflections: "none" },
  post: post({ vignette: 0.1 }),
  materials: { ...textMaterials, ...surfaces, paper: { color: bone, roughness: 0.92, specular: 0.15, emissive: bone, emissive_intensity: 0.3 }, barMat: { color: "#cfc9bd", roughness: 0.8 } },
  nodes,
  timeline: { duration: 6, loop: "once", tracks },
  exports: { slide: { preset: "slide_16x9", seamless_loop: false } },
}));

export default scene;
