// Type-level tests for the helpers (compiled by `tsc -p packages/scene`).
import { defineScene, key, mesh, patch, shape, spring, text, track, type PathValue, type Vec3 } from "../src/index.ts";

export const scene = defineScene({
  materials: { chrome: { preset: "chrome" } },
  nodes: {
    orb: { mesh: mesh({ sphere: { radius: 1 } }, { material: "chrome" }) },
    card: { mesh: shape({ rect: [2, 1], radius: 0.1 }), layer: 1 },
    title: { text: text("Hello", { size: 0.4 }) },
  },
  timeline: {
    tracks: {
      bob: track("orb", "position", [key(0, [0, 0, 0]), key(1, [0, 1, 0], spring({ damping: 10 }))]),
      fade: track("title", "opacity", [key(0, 0), key(0.5, 1, "ease_out_cubic")]),
      tint: track("orb", "color", [key(0, "#ff3366"), key(1, "#3366ff")]),
    },
  },
});

// @ts-expect-error a typo in a scene field.
defineScene({ nodez: {} });
// @ts-expect-error position keys take `[x, y, z]`, not a number.
track("orb", "position", [key(0, 1)]);
// @ts-expect-error opacity keys take a number.
track("orb", "opacity", [key(0, [0, 0, 0])]);
// @ts-expect-error not an animatable property.
track("orb", "positon", []);
// @ts-expect-error not an easing.
key(0, 1, "bouncy");
// @ts-expect-error unknown geometry.
mesh({ cube: {} });

// Patch paths are checked and values typed by path.
export const ops = [
  patch.replace("/nodes/orb/transform/position", [0, 1, 0]),
  patch.add("/nodes/ring", { mesh: mesh({ torus: {} }) }),
  patch.add("/timeline/tracks/bob/keyframes/-", { t: 2, value: [0, 0, 0] }),
  patch.replace("/materials/chrome/color", "#ffffff"),
  patch.remove("/nodes/ring"),
  patch.move("/nodes/orb", "/nodes/orb2"),
];
// @ts-expect-error `transfrom` is a typo.
patch.replace("/nodes/orb/transfrom/position", [0, 1, 0]);
// @ts-expect-error a position is `[x, y, z]`.
patch.replace("/nodes/orb/transform/position", "up");
// @ts-expect-error no such field on a material.
patch.remove("/materials/chrome/colour");

export const v: Vec3 = [0, 0, 0] satisfies PathValue<"/nodes/a/transform/position">;
