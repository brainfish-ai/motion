/**
 * examples/svg-painter.json in TypeScript: an agent-drawn SVG character
 * (examples/svg/painter.svg), rigged and animated through its part ids.
 * Part ids autocomplete from the generated examples/svg/painter.svg.ts
 * (`npm run gen:svg-ids -- examples/svg/painter.svg`).
 *
 *   node examples/ts/svg-painter.ts > svg-painter.json
 */
import { defineScene, file, key, parts, svg, track, type Vec3 } from "@motion-sdk/scene";
import type { PainterIds } from "../svg/painter.svg.ts";

const drawing = file<PainterIds>("../svg/painter.svg", import.meta.url);
const painter = svg(drawing, {
  width: 8,
  bones: {
    // Paint bucket hangs from the right hand and swings with his stride.
    bucket: { parent: "arm-right" },
    // Bird perches on the roller pole and bobs along with it.
    bird: { parent: "roller" },
  },
  morph: { mouth: ["mouth-grin", "mouth-oh"] },
});
const part = parts("painter", drawing);

const z = (deg: number): Vec3 => [0, 0, deg];
const turn = (id: PainterIds, ...keys: [number, number][]) =>
  track(part(id), "rotation", keys.map(([t, deg]) => key(t, z(deg))), { curve: "smooth" });

export const scene = defineScene({
  version: "0.1",
  meta: { title: "SVG painter: an agent-drawn character, rigged by its SVG ids" },
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 8, position: [0, 0, 10], target: [0, 0, 0] },
  environment: { background: { solid: "#23935c" } },
  nodes: { painter },
  timeline: {
    duration: 3,
    loop: "loop",
    tracks: {
      bob: track(
        part("pip"),
        "position",
        [key(0, [0, 0, 0]), key(0.75, [0, 0.12, 0]), key(1.5, [0, 0, 0]), key(2.25, [0, 0.12, 0]), key(3, [0, 0, 0])],
        { curve: "smooth" },
      ),
      stride_left: turn("leg-left", [0, 0], [0.75, -10], [1.5, 0], [2.25, 10], [3, 0]),
      stride_right: turn("leg-right", [0, 0], [0.75, 10], [1.5, 0], [2.25, -10], [3, 0]),
      arm_swing: turn("arm-right", [0, 0], [0.75, -8], [1.5, 0], [2.25, 8], [3, 0]),
      bucket_sway: turn("bucket", [0, 0], [0.75, 11], [1.5, 0], [2.25, -11], [3, 0]),
      roller_bounce: turn("roller", [0, 0], [0.75, 2.5], [1.5, -1.5], [2.25, 2.5], [3, 0]),
      bird_hop: turn("bird", [0, 0], [0.75, -6], [1.5, 4], [2.25, -5], [3, 0]),
      tilt: turn("head", [0, 0], [1, 5], [2, -4], [3, 0]),
      cap_nod: turn("beret", [0, 0], [0.75, -3], [1.5, 2], [2.25, -3], [3, 0]),
      talk: track(part("mouth"), "morph", [key(0, 0), key(0.75, 1), key(1.5, 2), key(2.25, 1), key(3, 0)], { curve: "smooth" }),
      // Dropping yellow paint from the roller and bucket (staggered gravity falls)
      drop_r1_pos: track(
        part("drop-roller-1"),
        "position",
        [key(0, [0, 0, 0]), key(0.25, [0, -0.08, 0]), key(1.15, [0, -4.4, 0]), key(1.2, [0, 0, 0]), key(3, [0, 0, 0])],
        { curve: "linear" },
      ),
      drop_r1_op: track(
        part("drop-roller-1"),
        "opacity",
        [key(0, 0), key(0.2, 1), key(0.95, 1), key(1.15, 0), key(3, 0)],
        { curve: "linear" },
      ),
      drop_r2_pos: track(
        part("drop-roller-2"),
        "position",
        [key(0, [0, 0, 0]), key(1.4, [0, 0, 0]), key(1.65, [0, -0.08, 0]), key(2.6, [0, -4.4, 0]), key(2.65, [0, 0, 0]), key(3, [0, 0, 0])],
        { curve: "linear" },
      ),
      drop_r2_op: track(
        part("drop-roller-2"),
        "opacity",
        [key(0, 0), key(1.4, 0), key(1.6, 1), key(2.4, 1), key(2.6, 0), key(3, 0)],
        { curve: "linear" },
      ),
      drop_b_pos: track(
        part("drop-bucket"),
        "position",
        [key(0, [0, 0, 0]), key(0.7, [0, 0, 0]), key(0.95, [0, -0.06, 0]), key(1.75, [0, -1.9, 0]), key(1.8, [0, 0, 0]), key(3, [0, 0, 0])],
        { curve: "linear" },
      ),
      drop_b_op: track(
        part("drop-bucket"),
        "opacity",
        [key(0, 0), key(0.7, 0), key(0.9, 1), key(1.55, 1), key(1.75, 0), key(3, 0)],
        { curve: "linear" },
      ),
    },
  },
  exports: { square: { preset: "x_1x1" } },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
