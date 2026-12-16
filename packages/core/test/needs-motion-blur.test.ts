import assert from "node:assert/strict";
import { test } from "node:test";
import { needsMotionBlur } from "../src/needs-motion-blur.ts";

test("needsMotionBlur detects post.motion_blur only", () => {
  assert.equal(
    needsMotionBlur(JSON.stringify({ post: { motion_blur: { shutter: 0.5, samples: 16 } } })),
    true,
  );
  assert.equal(
    needsMotionBlur(JSON.stringify({ export: { x: { motion_blur: { samples: 8 } } } })),
    false,
  );
  assert.equal(
    needsMotionBlur(
      JSON.stringify({
        timeline: { shots: [{ start: 0, duration: 1, motion_blur: { samples: 8 } }] },
      }),
    ),
    false,
  );
  assert.equal(needsMotionBlur(JSON.stringify({ post: { bloom: 0.5 } })), false);
  assert.equal(needsMotionBlur("not json"), false);
});