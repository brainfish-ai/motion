/**
 * README example, "In the browser": play a typed scene on a canvas and stream
 * path-checked patches into it. Type-checked by `tsc -p examples/ts/browser`.
 */
import { createPlayer } from "@motion-sdk/core";
import { key, mesh, patch, track } from "@motion-sdk/scene";
import scene from "./../hello-orb.ts";

declare const canvas: HTMLCanvasElement;

const player = await createPlayer(canvas, scene);

// Live edits: the path and the value are checked against the scene types.
player.patch([
  patch.replace("/materials/chrome/color", "#ffcc66"),
  patch.add("/nodes/ring", { mesh: mesh({ torus: { radius: 1.6, tube: 0.05 } }, { material: "chrome" }) }),
  patch.add("/timeline/tracks/ring_spin", track("ring", "rotation", [key(0, [90, 0, 0]), key(3, [90, 360, 0])])),
]);
