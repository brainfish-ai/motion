/** Prompt: product / unboxing-lid-reveal. A white paperboard box on a warm grey sweep; the lid lifts away and an aluminium hub rises out of a charcoal foam tray with one red pull ribbon. */
import { defineScene, key, mesh, track } from "@motion-sdk/scene";
import type { Node } from "@motion-sdk/scene";
import { light, post, real, used } from "./_art.ts";

// Paperboard box, open: a floor and four thin walls so the cavity is real.
const wall = (id: string, size: [number, number, number], position: [number, number, number]): [string, Node] => [id, { transform: { position }, mesh: mesh({ box: { size } }, { material: "board" }) }];
const foam = (id: string, size: [number, number, number], position: [number, number, number]): [string, Node] => [id, { transform: { position }, mesh: mesh({ box: { size } }, { material: "foam" }) }];

const scene = defineScene(used({
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { position: [4.6, 4.5, 7.4], target: [0, 1.0, 0], fov: 30 },
  lighting: light(0.95),
  environment: { background: { solid: real.sweep }, fog: { color: real.sweep, density: 0.012, scatter: 0 }, reflections: "studio" },
  post: post({ grain: 0.04, vignette: 0.15 }),
  materials: {
    sweep: real.paperSweep,
    board: real.paperboard,
    foam: real.foam,
    hub: real.aluminium,
    lens: real.blackGlass,
    ribbon: real.ribbon,
  },
  nodes: {
    floor: { mesh: mesh({ plane: { size: [240, 240] } }, { material: "sweep" }), transform: { rotation: [-90, 0, 0] } },
    ...Object.fromEntries([
      wall("boxFloor", [2.4, 0.06, 2.4], [0, 0.03, 0]),
      wall("wallN", [2.4, 1, 0.06], [0, 0.5, -1.17]),
      wall("wallS", [2.4, 1, 0.06], [0, 0.5, 1.17]),
      wall("wallW", [0.06, 1, 2.28], [-1.17, 0.5, 0]),
      wall("wallE", [0.06, 1, 2.28], [1.17, 0.5, 0]),
      // Foam tray: four strips around a 1.3 square slot, and the slot floor.
      foam("foamN", [2.28, 0.8, 0.49], [0, 0.46, -0.895]),
      foam("foamS", [2.28, 0.8, 0.49], [0, 0.46, 0.895]),
      foam("foamW", [0.49, 0.8, 1.3], [-0.895, 0.46, 0]),
      foam("foamE", [0.49, 0.8, 1.3], [0.895, 0.46, 0]),
      foam("foamSlot", [1.3, 0.4, 1.3], [0, 0.26, 0]),
    ]),
    ribbon: { transform: { position: [0.55, 0.868, 0.9] }, mesh: mesh({ box: { size: [0.2, 0.012, 0.52] } }, { material: "ribbon" }) },
    lid: { transform: { position: [0, 1.14, 0] }, mesh: mesh({ rounded_box: { size: [2.5, 0.28, 2.5], radius: 0.03 } }, { material: "board" }) },
    hub: { transform: { position: [0, 0.62, 0] }, mesh: mesh({ rounded_box: { size: [1.2, 0.3, 1.2], radius: 0.14 } }, { material: "hub" }) },
    hubTop: { parent: "hub", transform: { position: [0, 0.152, 0] }, mesh: mesh({ cylinder: { radius: 0.3, height: 0.012 } }, { material: "lens" }) },
  },
  shots: [
    { name: "settle", duration: 6, camera: { position: [4.6, 4.5, 7.4], target: [0, 1.0, 0], fov: 30 }, to: { position: [4.0, 3.7, 6.4], target: [0, 1.3, 0], fov: 30 }, easing: "ease_in_out_quart" },
  ],
  timeline: {
    duration: 6,
    loop: "once",
    tracks: {
      lidUp: track("lid", "position", [key(0.4, [0, 1.14, 0], "ease_in_out_quart"), key(1.8, [0, 6.5, 0])]),
      lidTilt: track("lid", "rotation", [key(0.4, [0, 0, 0], "ease_in_out_quart"), key(1.8, [8, 25, 0])]),
      hubUp: track("hub", "position", [key(1.6, [0, 0.62, 0], "ease_out_expo"), key(3.2, [0, 2.0, 0])]),
      hubTurn: track("hub", "rotation", [key(1.6, [0, -20, 0], "ease_in_out_quart"), key(6, [0, 160, 0])]),
    },
  },
}));

export default scene;
