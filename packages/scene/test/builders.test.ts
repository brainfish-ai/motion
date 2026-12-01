import { test } from "node:test";
import assert from "node:assert/strict";
import { cubicBezier, defineScene, key, mesh, patch, shape, spring, steps, text, track } from "../src/index.ts";

test("helpers build the plain JSON document", () => {
  const scene = defineScene({
    nodes: { orb: { mesh: mesh({ sphere: {} }, { material: "chrome" }) }, t: { text: text("Hi", { size: 1 }) } },
    timeline: { tracks: { a: track("orb", "opacity", [key(0, 0), key(1, 1, spring({ stiffness: 200 }))], { curve: "smooth" }) } },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(scene)), {
    nodes: { orb: { mesh: { geometry: { sphere: {} }, material: "chrome" } }, t: { text: { content: "Hi", size: 1 } } },
    timeline: {
      tracks: {
        a: {
          target: "orb",
          property: "opacity",
          keyframes: [
            { t: 0, value: 0 },
            { t: 1, value: 1, easing: { spring: { stiffness: 200 } } },
          ],
          curve: "smooth",
        },
      },
    },
  });
  assert.deepEqual(shape({ circle: 1 }), { geometry: { shape: { circle: 1 } } });
  assert.deepEqual(cubicBezier(0.2, 0.8, 0.2, 1), { cubic_bezier: [0.2, 0.8, 0.2, 1] });
  assert.deepEqual(steps(4), { steps: 4 });
});

test("patch helpers emit RFC 6902 ops", () => {
  assert.deepEqual(patch.replace("/nodes/orb/transform/position", [0, 1, 0]), {
    op: "replace",
    path: "/nodes/orb/transform/position",
    value: [0, 1, 0],
  });
  assert.deepEqual(patch.remove("/nodes/orb"), { op: "remove", path: "/nodes/orb" });
  assert.deepEqual(patch.move("/nodes/a", "/nodes/b"), { op: "move", from: "/nodes/a", path: "/nodes/b" });
  assert.deepEqual(patch.copy("/nodes/a", "/nodes/b"), { op: "copy", from: "/nodes/a", path: "/nodes/b" });
  assert.deepEqual(patch.test("/timeline/duration", 5), { op: "test", path: "/timeline/duration", value: 5 });
  assert.deepEqual(patch.add("/shots/-", { duration: 2 }), { op: "add", path: "/shots/-", value: { duration: 2 } });
});
