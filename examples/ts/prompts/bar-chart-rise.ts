/** Prompt: data / bar-chart-rise. Six matte bars rise one after another on an ink floor; only the latest month is vermilion. Headline flush left. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { ink, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const data = [
  { label: "Jan", value: 32 },
  { label: "Feb", value: 41 },
  { label: "Mar", value: 38 },
  { label: "Apr", value: 56 },
  { label: "May", value: 63 },
  { label: "Jun", value: 79 },
];
const max = Math.max(...data.map((d) => d.value));
const L = -6.3;
const nodes: Record<string, Node> = {
  floor: { mesh: mesh({ plane: { size: [80, 80] } }, { material: "s_floor" }), transform: { rotation: [-90, 0, 0] } },
  tag: label("Monthly active users / 2026", [L, 5.75, 0], "t_stone", 0.15),
  headline: { transform: { position: [L, 4.75, 0] }, text: { content: "Up 2.5x\nsince January.", font: "display_black", size: 0.62, align: "left", letter_spacing: -0.035, material: "t_bone", animate_in: { preset: "fade_up", start: 0.2, stagger: 0.1 } } },
  unit: label("Thousands", [L, 3.35, 0], "t_stone", 0.13),
};
const tracks: Record<string, Track> = {};
data.forEach((d, i) => {
  const x = -1.0 + i * 1.42;
  const h = (d.value / max) * 4.8;
  const t0 = 0.5 + i * 0.22;
  const last = i === data.length - 1;
  nodes[`bar${i}`] = { transform: { position: [x, 0, 0], scale: [1, 0.001, 1] } };
  nodes[`body${i}`] = { parent: `bar${i}`, transform: { position: [0, 0.5, 0] }, mesh: mesh({ box: { size: [0.86, 1, 0.86] } }, { material: last ? "s_accent" : "barMat" }) };
  nodes[`label${i}`] = { ...label(d.label, [x, h + 0.75, 0], "t_stone", 0.13, "center"), opacity: 0 };
  tracks[`showl${i}`] = track(`label${i}`, "opacity", [key(t0 + 0.3, 0, "ease_out_quad"), key(t0 + 0.7, 1)]);
  nodes[`value${i}`] = { transform: { position: [x, h + 0.35, 0] }, text: { content: String(d.value), font: "jetbrains_mono", size: 0.24, align: "center", material: last ? "t_accent" : "t_bone", dynamic: { counter: { from: 0, to: d.value, duration: 0.9 } } }, opacity: 0 };
  tracks[`grow${i}`] = track(`bar${i}`, "scale", [key(t0, [1, 0.001, 1], "ease_out_expo"), key(t0 + 1.1, [1, h, 1])]);
  tracks[`show${i}`] = track(`value${i}`, "opacity", [key(t0 + 0.3, 0, "ease_out_quad"), key(t0 + 0.7, 1)]);
});

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0.6, 4.6, 15.5], target: [0.6, 3.7, 0], fov: 30 },
  lighting: light(1),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.01, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, barMat: { color: "#cfc9bd", roughness: 0.85, specular: 0.2 } },
  nodes,
  shots: [
    { name: "settle", duration: 5, camera: { position: [0.6, 4.6, 15.5], target: [0.6, 3.7, 0], fov: 30 }, to: { position: [0.6, 4.4, 15], target: [0.6, 3.7, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 5, loop: "once", tracks },
}));

export default scene;
