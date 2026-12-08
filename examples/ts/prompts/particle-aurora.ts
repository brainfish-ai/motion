/** Prompt: generative / particle-aurora. An aurora drawn in hairlines: green curtains with a rose fringe above a dark ridge under a deep blue night sky, sparse stars, a slow drift. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { post, used } from "./_art.ts";

// Each curtain is a row of thin vertical lines along a gentle S-curve. A line's
// length breathes on a sine so a slow wave runs along the curtain; 10 s loop.
const curtains = [
  { id: "a", n: 150, x0: -26, x1: 22, z: -30, y: 13, len: 6, amp: 4, mat: "lineGreen" },
  { id: "b", n: 120, x0: -14, x1: 30, z: -40, y: 15, len: 5, amp: 5, mat: "lineTeal" },
  { id: "c", n: 90, x0: -22, x1: 14, z: -28, y: 15.5, len: 1.8, amp: 3, mat: "lineRose" },
] as const;
const nodes: Record<string, Node> = {
  ridge: { transform: { position: [0, -2, -24] }, mesh: { geometry: { terrain: { size: [140, 40], height: 6, scale: 24, ridged: true } }, material: "ridge" } },
  stars: { transform: { position: [0, 16, -32] }, particles: { preset: "starfield", count: 160, emitter: { sphere: { radius: 40 } }, size: 0.05 } },
};
const tracks: Record<string, Track> = {};
for (const c of curtains) {
  for (let i = 0; i < c.n; i++) {
    const u = i / (c.n - 1);
    const x = c.x0 + (c.x1 - c.x0) * u;
    const z = c.z + Math.sin(u * Math.PI * 1.6) * c.amp;
    const id = `${c.id}${i}`;
    const h = (t: number) => c.len * (0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin((t / 10) * Math.PI * 2 + u * 9), 2));
    nodes[id] = { transform: { position: [x, c.y, z], scale: [1, h(0), 1] } };
    nodes[`${id}l`] = { parent: id, transform: { position: [0, -0.5, 0] }, mesh: { geometry: { box: { size: [0.02, 1, 0.02] } }, material: c.mat, cast_shadows: false } };
    tracks[id] = track(id, "scale", [0, 2.5, 5, 7.5, 10].map((t) => key(t, [1, h(t), 1], "ease_in_out_sine")));
  }
}

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 1.5, 12], target: [0, 5.5, -10], fov: 34 },
  lighting: { lights: { moon: { directional: { direction: [0.3, -0.4, -0.85], color: "#9fb6ec", intensity: 0.8 } }, fill: { ambient: { color: "#6d86c0", intensity: 0.12 } } } },
  environment: { background: { linear_gradient: { from: "#0a1a33", to: "#02060f", angle: 0 } }, fog: { color: "#050c1a", density: 0.008, scatter: 0 } },
  post: post({ bloom: 0.3, bloom_threshold: 0.9, vignette: 0.25 }),
  materials: {
    ridge: { color: "#1a2233", roughness: 1, specular: 0 },
    lineGreen: { color: "#5dffa6", unlit: true, blend: "add", opacity: 0.55 },
    lineTeal: { color: "#2fc9b0", unlit: true, blend: "add", opacity: 0.3 },
    lineRose: { color: "#e0509f", unlit: true, blend: "add", opacity: 0.55 },
  },
  nodes,
  timeline: { duration: 10, loop: "loop", tracks: { ...tracks, drift: track("$camera", "position", [key(0, [-0.6, 1.5, 12], "ease_in_out_sine"), key(5, [0.6, 1.6, 12], "ease_in_out_sine"), key(10, [-0.6, 1.5, 12])]) } },
}));

export default scene;
