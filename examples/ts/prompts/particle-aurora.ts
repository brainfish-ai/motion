/** Prompt: generative / particle-aurora. A restrained aurora: curtains of thin additive bone lines hanging over a black ridge, one low vermilion band, sparse stars, a slow drift. */
import { defineScene, key, track } from "@motion-sdk/scene";
import type { Node, Track } from "@motion-sdk/scene";
import { ink, post, surfaces, textMaterials, used } from "./_art.ts";

// Each curtain is a row of thin vertical lines along a gentle S-curve. A line's
// length breathes on a sine so a slow wave runs along the curtain; 10 s loop.
const curtains = [
  { id: "a", n: 150, x0: -26, x1: 22, z: -30, y: 13, len: 6, amp: 4, mat: "lineBone" },
  { id: "b", n: 120, x0: -14, x1: 30, z: -40, y: 15, len: 5, amp: 5, mat: "lineStone" },
  { id: "c", n: 60, x0: -18, x1: 2, z: -26, y: 8.5, len: 1.6, amp: 2, mat: "lineAccent" },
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
  lighting: { rig: null, lights: { moon: { directional: { direction: [0.3, -0.4, -0.85], color: "#d6e0ff", intensity: 0.5 } }, fill: { ambient: { color: "#e9e4da", intensity: 0.05 } } } },
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.012, scatter: 0 } },
  post: post({ bloom: 0.3, bloom_threshold: 0.9, vignette: 0.25 }),
  materials: {
    ...textMaterials,
    ...surfaces,
    ridge: { color: "#0a0a09", roughness: 1, specular: 0 },
    lineBone: { color: "#ece7dd", unlit: true, blend: "add", opacity: 0.32 },
    lineStone: { color: "#8c877e", unlit: true, blend: "add", opacity: 0.3 },
    lineAccent: { color: "#ff4a1c", unlit: true, blend: "add", opacity: 0.55 },
  },
  nodes,
  timeline: { duration: 10, loop: "loop", tracks: { ...tracks, drift: track("$camera", "position", [key(0, [-0.6, 1.5, 12], "ease_in_out_sine"), key(5, [0.6, 1.6, 12], "ease_in_out_sine"), key(10, [-0.6, 1.5, 12])]) } },
}));

export default scene;
