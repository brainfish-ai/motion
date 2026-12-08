/** Prompt: generative / seeded-skyline. A 14x14 seeded city of concrete, stone and glass towers on dark asphalt under a low warm sun and a hazy evening sky, one taller glass tower; edit SEED for a new city. One slow eased arc. */
import { defineScene, mesh } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { post, used } from "./_art.ts";

const SEED = 7;
const rand = (() => { let s = SEED * 2654435761 >>> 0; return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296); })();
// Concrete 0.25 to 0.4 albedo, pale stone, and two glass curtain-wall blues.
const tints = ["#8f8e89", "#a3a19a", "#b5b0a4", "#7d8083", "#6d8090", "#56697a"] as const;
const nodes: Record<string, Node> = {
  ground: { mesh: mesh({ plane: { size: [500, 500] } }, { material: "asphalt" }), transform: { rotation: [-90, 0, 0] } },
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
if (top?.mesh) top.mesh = { ...top.mesh, material: "glass" };
if (top) delete top.color;

const scene = defineScene(used({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [21, 10, 21], target: [0, 3.4, 0], fov: 30 },
  lighting: {
    lights: {
      fill: { ambient: { color: "#b4c4de", intensity: 0.9 } },
      sun: { directional: { direction: [0.7, -0.45, -0.5], color: "#ffcf9e", intensity: 2.4, cast_shadows: true } },
      sky: { directional: { direction: [-0.4, -0.6, 0.6], color: "#9fb4d6", intensity: 0.4 } },
    },
    shadows: { softness: 0.5 },
  },
  environment: { background: { sky: { zenith: "#4d74a8", horizon: "#f1cfa8", ground: "#34353a", sun: null, clouds: null, haze: 0.5 } }, fog: { color: "#e4c8a8", density: 0.012, scatter: 0 }, reflections: "sky" },
  post: post(),
  materials: {
    tower: { color: "#ffffff", roughness: 0.85, specular: 0.2 },
    asphalt: { color: "#8d8c88", roughness: 1, specular: 0 },
    glass: { color: "#7f9fb8", metalness: 0.6, roughness: 0.12 },
  },
  nodes,
  shots: [
    { name: "arc", duration: 10, camera: { position: [21, 10, 21], target: [0, 3.4, 0], fov: 30 }, to: { position: [10, 9.5, 27], target: [0, 3.4, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: { duration: 10, loop: "once" },
}));

export default scene;
