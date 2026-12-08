/** Prompt: generative / seeded-skyline. A 14x14 seeded city of matte bone towers on a bone ground under a low warm sun, one vermilion tower; edit SEED for a new city. One slow eased arc. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { bone, post, surfaces, textMaterials, used } from "./_art.ts";

const SEED = 7;
const rand = (() => { let s = SEED * 2654435761 >>> 0; return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296); })();
const tints = ["#e4ded2", "#d9d3c7", "#cfc9bd", "#ece7dd"] as const;
const nodes: Record<string, Node> = {
  ground: { mesh: mesh({ plane: { size: [500, 500] } }, { material: "s_cyc" }), transform: { rotation: [-90, 0, 0] } },
};
const G = 14;
let tallest = { id: "", h: 0 };
for (let ix = 0; ix < G; ix++) for (let iz = 0; iz < G; iz++) {
  if (rand() < 0.18) continue;
  const centre = 1 - Math.hypot(ix - G / 2, iz - G / 2) / (G * 0.7);
  const h = 0.6 + rand() * 3 + Math.max(0, centre) * 7 * rand();
  const w = 0.55 + rand() * 0.3;
  const id = `b${ix}_${iz}`;
  if (h > tallest.h) tallest = { id, h };
  nodes[id] = {
    transform: { position: [(ix - G / 2 + 0.5) * 1.1, h / 2, (iz - G / 2 + 0.5) * 1.1] },
    color: tints[Math.floor(rand() * tints.length)],
    mesh: mesh({ box: { size: [w, h, w] } }, { material: "tower" }),
  };
}
const top = nodes[tallest.id];
if (top?.mesh) top.mesh = { ...top.mesh, material: "s_accent" };
if (top) delete top.color;

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [21, 10, 21], target: [0, 3.4, 0], fov: 30 },
  lighting: {
    rig: null,
    lights: {
      fill: { ambient: { color: "#e9e4da", intensity: 0.35 } },
      sun: { directional: { direction: [-0.75, -0.42, -0.5], color: "#ffe6cc", intensity: 2.4, cast_shadows: true } },
      sky: { directional: { direction: [0.4, -0.6, 0.6], color: "#d6e0ff", intensity: 0.5 } },
    },
    shadows: { softness: 0.5 },
  },
  environment: { background: { solid: bone }, fog: { color: bone, density: 0.018, scatter: 0 }, reflections: "none" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, tower: { color: "#ffffff", roughness: 0.9, specular: 0.15 } },
  nodes,
  shots: [
    { name: "arc", duration: 10, camera: { position: [21, 10, 21], target: [0, 3.4, 0], fov: 30 }, to: { position: [10, 9.5, 27], target: [0, 3.4, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 10, loop: "once" },
}));

export default scene;
