/** Prompt: product / unboxing-lid-reveal. A bone box on an ink set; the lid lifts away and a gloss-black puck rises out of a vermilion liner. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import { ink, light, post, surfaces, textMaterials, used } from "./_art.ts";

const scene = defineScene(used({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [5.2, 4.4, 8.4], target: [0, 1.25, 0], fov: 30 },
  lighting: light(1),
  environment: { background: { solid: ink }, fog: { color: ink, density: 0.04, scatter: 0 }, reflections: "studio" },
  post: post(),
  materials: { ...textMaterials, ...surfaces, box: { color: "#e4ded2", roughness: 0.75 }, puck: { color: "#1b1a17", roughness: 0.32 }, liner: { color: "#b8321a", roughness: 0.95, specular: 0.1 } },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [40, 40] } }, { material: "s_floor" }), transform: { rotation: [-90, 0, 0] } },
    base: { transform: { position: [0, 0.5, 0] }, mesh: mesh({ rounded_box: { size: [2.4, 1, 2.4], radius: 0.03 } }, { material: "box" }) },
    liner: { transform: { position: [0, 1.0, 0] }, mesh: mesh({ box: { size: [2.2, 0.02, 2.2] } }, { material: "liner" }) },
    lid: { transform: { position: [0, 1.11, 0] }, mesh: mesh({ rounded_box: { size: [2.5, 0.22, 2.5], radius: 0.03 } }, { material: "box" }) },
    puck: { transform: { position: [0, 0.9, 0], rotation: [70, 0, 0] }, mesh: mesh({ cylinder: { radius: 0.6, height: 0.22 } }, { material: "puck" }) },
  },
  shots: [
    { name: "settle", duration: 6, camera: { position: [5.2, 4.4, 8.4], target: [0, 1.25, 0], fov: 30 }, to: { position: [4.6, 3.6, 7.6], target: [0, 1.5, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      lidUp: track("lid", "position", [key(0.4, [0, 1.11, 0], "ease_in_out_quart"), key(1.8, [0, 6.5, 0])]),
      lidTilt: track("lid", "rotation", [key(0.4, [0, 0, 0], "ease_in_out_quart"), key(1.8, [8, 25, 0])]),
      puckUp: track("puck", "position", [key(1.6, [0, 0.9, 0], "ease_out_expo"), key(3.2, [0, 2.3, 0])]),
      puckTurn: track("puck", "rotation", [key(1.6, [70, 0, 0], "ease_in_out_quart"), key(6, [70, 0, 160])]),
    },
  },
}));

export default scene;
