/** Prompt: data / leaderboard-race. Five horizontal bars race and swap places, labels follow. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";

const names = ["Atlas", "Borealis", "Cirrus", "Delta", "Ember"];
const colors = ["#6aa8ff", "#7cf5c2", "#ffb454", "#ff6a8a", "#c08bff"];
// score at t = 0, 2, 4, 6 seconds
const scores = [[2, 5, 9, 12], [6, 7, 8, 10], [4, 6, 10, 14], [9, 9, 9, 9], [1, 4, 6, 8]];
const row = (rank: number) => 3 - rank * 1.5;
const rankAt = (s: number, k: number) => scores.map((r, i) => [i, r[k]] as const).sort((a, b) => b[1] - a[1]).findIndex(([i]) => i === s);
const nodes: Record<string, Node> = {};
const tracks: Record<string, Track> = {};
names.forEach((name, s) => {
  nodes[`row${s}`] = { transform: { position: [-6, row(rankAt(s, 0)), 0] } };
  nodes[`bar${s}`] = { parent: `row${s}`, transform: { position: [0, 0, 0], scale: [scores[s][0], 1, 1] }, mesh: { geometry: { box: { size: [1, 0.9, 0.2] } }, material: `m${s}` } };
  nodes[`name${s}`] = { parent: `row${s}`, transform: { position: [-0.9, 0, 0.2] }, text: { content: name, font: "inter_bold", size: 0.36, align: "right", material: "white" } };
  const ks = [0, 2, 4, 6];
  tracks[`rank${s}`] = track(`row${s}`, "position", ks.map((t, k) => key(t, [-6, row(rankAt(s, k)), 0], "ease_in_out_cubic")));
  tracks[`len${s}`] = track(`bar${s}`, "scale", ks.map((t, k) => key(t, [scores[s][k] * 0.9 + 0.2, 1, 1], "ease_in_out_cubic")));
});
// Bars grow from x = 0: shift each bar by half its length via a matching position track.
names.forEach((_, s) => {
  const ks = [0, 2, 4, 6];
  tracks[`shift${s}`] = track(`bar${s}`, "position", ks.map((t, k) => key(t, [(scores[s][k] * 0.9 + 0.2) / 2, 0, 0], "ease_in_out_cubic")));
});

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 10, position: [0, 0, 10] },
  environment: { background: { linear_gradient: { from: "#0e1226", to: "#05060e", angle: 0 } } },
  materials: {
    white: { color: "#ffffff", unlit: true },
    ...Object.fromEntries(colors.map((c, i) => [`m${i}`, { color: c, unlit: true }])),
  },
  nodes: { title: { transform: { position: [0, 4.4, 0] }, text: { content: "Weekly race", font: "inter_bold", size: 0.5, material: "white" } }, ...nodes },
  timeline: { duration: 6, loop: "once", tracks },
});

export default scene;
