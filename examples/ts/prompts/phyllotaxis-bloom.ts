/** Prompt: generative / phyllotaxis-bloom. 300 spheres placed by the golden angle, colour sweeping around the spiral, slow spin loop. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const N = 300;
const golden = Math.PI * (3 - Math.sqrt(5));
const hex = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
const hsl = (h: number, s: number, l: number): `#${string}` => {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h * 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
};
const nodes: Record<string, Node> = { bloom: {} };
for (let i = 0; i < N; i++) {
  const r = 0.28 * Math.sqrt(i), a = i * golden;
  nodes[`p${i}`] = {
    parent: "bloom",
    transform: { position: [r * Math.cos(a), r * Math.sin(a), 0] },
    color: hsl((i / N) * 0.85, 0.8, 0.6),
    mesh: mesh({ sphere: { radius: 0.05 + 0.1 * (i / N) } }, { material: "bead" }),
  };
}

const scene = defineScene({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0, 11], target: [0, 0, 0], fov: 40 },
  lighting: { rig: "studio_soft" },
  environment: { background: { solid: "#07060d" } },
  post: { bloom: 0.9, bloom_threshold: 0.7, tone_mapping: "agx" },
  materials: { bead: { preset: "glossy_plastic", emissive_intensity: 0.6 } },
  nodes,
  timeline: { duration: 12, loop: "loop", tracks: { turn: track("bloom", "rotation", [key(0, [0, 0, 0], "linear"), key(12, [0, 0, 360])]) } },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
});

export default scene;
