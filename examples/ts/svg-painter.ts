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
    // Bendable arms: skinned from a base inside the smock (so the sleeve
    // stays on at the shoulder) through the pivot, elbow and wrist.
    "arm-right": { base: [222, 240], joints: [[260, 214], [276, 186]] },
    "arm-left": { base: [178, 240], joints: [[150, 262], [146, 286]] },
    // The brush hangs from the right arm's wrist.
    brush: { parent: "arm-right" },
  },
  morph: { mouth: ["mouth-grin", "mouth-oh"] },
});
const part = parts("painter", drawing);

const z = (deg: number): Vec3 => [0, 0, deg];
const turn = (id: PainterIds, ...keys: [number, number][]) =>
  track(part(id), "rotation", keys.map(([t, deg]) => key(t, z(deg))), { curve: "smooth" });

const bend = (id: PainterIds, ...keys: [number, number][]) =>
  track(part(id), "bend", keys.map(([t, deg]) => key(t, deg)), { curve: "smooth" });

export const scene = defineScene({
  version: "0.1",
  meta: { title: "SVG painter: an agent-drawn character, rigged by its SVG ids" },
  canvas: { width: 1080, height: 1080, fps: 30 },
  camera: { projection: "orthographic", ortho_height: 8, position: [0, 0, 10], target: [0, 0, 0] },
  environment: { background: { solid: "#ffe6c7" } },
  nodes: { painter },
  timeline: {
    duration: 3,
    loop: "loop",
    tracks: {
      wave: turn("arm-right", [0, 0], [0.75, 4], [1.5, -8], [2.25, 4], [3, 0]),
      curl: bend("arm-right", [0, 0], [0.75, 18], [1.5, -22], [2.25, 18], [3, 0]),
      sway: bend("arm-left", [0, 0], [1.5, -14], [3, 0]),
      dab: turn("brush", [0, 0], [0.5, -18], [1, 8], [1.5, -18], [2, 8], [2.5, -12], [3, 0]),
      tilt: turn("head", [0, 0], [1, 7], [2, -5], [3, 0]),
      blink: track(part("eyes"), "scale", [key(0, [1, 1, 1]), key(1.6, [1, 1, 1]), key(1.7, [1, 0.1, 1]), key(1.8, [1, 1, 1]), key(3, [1, 1, 1])], {
        curve: "linear",
      }),
      bob: track(part("pip"), "position", [key(0, [0, 0, 0]), key(0.75, [0, 0.12, 0]), key(1.5, [0, 0, 0]), key(2.25, [0, 0.12, 0]), key(3, [0, 0, 0])], {
        curve: "smooth",
      }),
      step: turn("leg-left", [0, 0], [0.75, -6], [1.5, 0], [2.25, -6], [3, 0]),
      talk: track(part("mouth"), "morph", [key(0, 0), key(0.75, 1), key(1.5, 2), key(2.25, 1), key(3, 0)], { curve: "smooth" }),
      sun: track(part("sun"), "scale", [key(0, [1, 1, 1]), key(1.5, [1.08, 1.08, 1]), key(3, [1, 1, 1])], { curve: "smooth" }),
    },
  },
  exports: { square: { preset: "x_1x1" } },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
