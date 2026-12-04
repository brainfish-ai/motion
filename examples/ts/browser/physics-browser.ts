/**
 * Physics page, "In the browser": play a physics scene live from the opt-in
 * physics bundle. Type-checked by `tsc -p examples/ts/browser`.
 */
import { createPlayer, needsPhysics, type PlayerOptions } from "@motion-sdk/core";
import type { Scene } from "@motion-sdk/scene";

declare const canvas: HTMLCanvasElement;

const scene: Scene = {
  camera: { position: [0, 2.5, 9], target: [0, 1.5, 0], fov: 40 },
  physics: { gravity: [0, -9.81, 0], ground: 0 },
  nodes: {
    crate: {
      transform: { position: [0, 3.2, 0], rotation: [20, 30, 10] },
      mesh: { geometry: { box: { size: [1.2, 1.2, 1.2] } }, material: "preset:ceramic" },
      body: { mass: 2, bounce: 0.2 },
    },
  },
  timeline: { duration: 3, loop: "once" },
};

// The crate has a `body`, so `physics: "auto"` (the default) already loads
// the physics bundle. Pass `true` when bodies, cloth or joints will be
// streamed into a scene that starts without them.
console.log(needsPhysics(JSON.stringify(scene))); // true
const options: PlayerOptions = { physics: true };
const player = await createPlayer(canvas, scene, options);

// The world is simulated once on load, so any time can be scrubbed.
player.seek(1.5);
