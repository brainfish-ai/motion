/** Prompt: generative / phyllotaxis-bloom. 300 matte beads on the golden angle, graded ink to stone on bone, every 21st bead vermilion; one slow turn, seamless loop. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { bone, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const N = 300;
const golden = Math.PI * (3 - Math.sqrt(5));
const mix = (a: string, b: string, t: number): `#${string}` => {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, "0")).join("")}`;
};
const nodes: Record<string, Node> = {
  bloom: {},
  tag: label("Phyllotaxis / 137.5 deg", [-6.05, 6.05, 0], "t_ink", 0.22),
  index: label("N = 300", [6.05, 6.05, 0], "t_stone", 0.22, "right"),
  foot: label("Every 21st seed marked", [-6.05, -6.2, 0], "t_stone", 0.22),
};
for (let i = 0; i < N; i++) {
  const r = 0.28 * Math.sqrt(i), a = i * golden;
  const marked = i > 0 && i % 21 === 0;
  nodes[`p${i}`] = {
    parent: "bloom",
    transform: { position: [r * Math.cos(a), r * Math.sin(a), 0] },
    ...(marked ? {} : { color: mix("#1b1a17", "#a39e94", i / N) }),
    mesh: mesh({ sphere: { radius: 0.05 + 0.1 * (i / N) } }, { material: marked ? "s_accent" : "bead" }),
  };
}

const scene = defineScene(used({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0, 26], target: [0, 0, 0], fov: 30 },
  lighting: light(1.2),
  environment: { background: { solid: bone }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, bead: { color: "#ffffff", roughness: 0.7, specular: 0.3 } },
  nodes,
  timeline: { duration: 12, loop: "loop", tracks: { turn: track("bloom", "rotation", [key(0, [0, 0, 0], "linear"), key(12, [0, 0, 360])]) } },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
}));

export default scene;
