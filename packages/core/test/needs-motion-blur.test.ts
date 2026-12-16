import assert from "node:assert/strict";
import { test } from "node:test";
import { needsPhysics } from "../src/needs-physics.ts";

test("needsPhysics detects post.motion_blur (not export/shot motion_blur)", () => {
  assert.equal(
    needsPhysics(JSON.stringify({ post: { motion_blur: { shutter: 0.5, samples: 16 } } })),
    true,
  );
  assert.equal(
    needsPhysics(JSON.stringify({ export: { x: { motion_blur: { samples: 8 } } } })),
    false,
  );
  assert.equal(
    needsPhysics(
      JSON.stringify({
        timeline: { shots: [{ start: 0, duration: 1, motion_blur: { samples: 8 } }] },
      }),
    ),
    false,
  );
  assert.equal(needsPhysics(JSON.stringify({ post: { bloom: 0.5 } })), false);
  assert.equal(needsPhysics("not json"), false);
});
