/** Prompt: motion graphics / loop-logo-sting. A seamless 1:1 loop on ink: a bone ceramic mark turning once inside one thin vermilion ring, mono caption flush left. No sparkles. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { ink, label, light, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [0, 0.3, 11], target: [0, 0.1, 0], fov: 30 },
  lighting: light(1.1),
  environment: { background: { solid: ink }, reflections: "studio" },
  post: post(),
  materials: { ...textMaterials, ...surfaces },
  nodes: {
    mark: { transform: { position: [0, 0.2, 0] }, mesh: mesh({ torus_knot: { radius: 0.85, tube: 0.26 } }, { material: "s_bone" }) },
    halo: { transform: { position: [0, 0.2, 0], rotation: [75, 0, 0] }, mesh: mesh({ torus: { radius: 2.0, tube: 0.012 } }, { material: "t_accent" }) },
    caption: label("Built by an agent", [-2.55, -2.45, 0], "t_bone", 0.15),
    index: label("Motion SDK", [2.55, -2.45, 0], "t_stone", 0.15, "right"),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      spin: track("mark", "rotation", [key(0, [0, 0, 0], "linear"), key(6, [0, 360, 0])]),
      tilt: track("halo", "rotation", [key(0, [75, 0, 0], "linear"), key(6, [75, 0, 360])]),
    },
  },
  exports: { x: { preset: "x_1x1", seamless_loop: true } },
}));

export default scene;
