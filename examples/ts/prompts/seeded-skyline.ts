/** Prompt: generative / seeded-skyline. A 14x14 seeded city of box towers with an 'edit the seed' constant, lit at dusk. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";

const SEED = 7;
const rand = (() => { let s = SEED * 2654435761 >>> 0; return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296); })();
const palette = ["#3b4a6b", "#556b8a", "#7a8ba8", "#2f3a56", "#8f6f8a"] as const;
const nodes: Record<string, Node> = {
  ground: { mesh: mesh({ plane: { size: [60, 60] } }, { material: "ground" }), transform: { rotation: [-90, 0, 0] } },
};
const G = 14;
for (let ix = 0; ix < G; ix++) for (let iz = 0; iz < G; iz++) {
  if (rand() < 0.18) continue;
  const centre = 1 - Math.hypot(ix - G / 2, iz - G / 2) / (G * 0.7);
  const h = 0.6 + rand() * 3 + Math.max(0, centre) * 7 * rand();
  const w = 0.55 + rand() * 0.3;
  nodes[`b${ix}_${iz}`] = {
    transform: { position: [(ix - G / 2 + 0.5) * 1.1, h / 2, (iz - G / 2 + 0.5) * 1.1] },
    color: palette[Math.floor(rand() * palette.length)],
    mesh: mesh({ box: { size: [w, h, w] } }, { material: "tower" }),
  };
}

const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [14, 11, 16], target: [0, 2, 0], fov: 36, move: { preset: "orbit", easing: "linear" } },
  lighting: { rig: "golden_hour" },
  environment: { background: { sky: {} }, fog: { density: 0.012 } },
  post: { bloom: 0.35, tone_mapping: "agx", vignette: 0.3 },
  materials: { ground: { preset: "matte_clay", color: "#1b1f2b" }, tower: { preset: "ceramic" } },
  nodes,
  timeline: { duration: 10, loop: "loop" },
});

export default scene;
