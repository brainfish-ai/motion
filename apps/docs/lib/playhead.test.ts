import { test } from "node:test"
import assert from "node:assert/strict"
import { timelineTime } from "./playhead.ts"

test("the scrub readout follows the engine's loop modes", () => {
  assert.equal(timelineTime(2.5, { duration: 6 }), 2.5)
  assert.equal(timelineTime(7.25, { duration: 6 }), 1.25)
  assert.equal(timelineTime(7.25, { duration: 6, loop: "loop" }), 1.25)
  assert.equal(timelineTime(7.25, { duration: 6, loop: "once" }), 6)
  assert.equal(timelineTime(7.5, { duration: 6, loop: "ping_pong" }), 4.5)
  assert.equal(timelineTime(13, { duration: 6, loop: "ping_pong" }), 1)
  // No duration: the caller's fallback, else unwrapped time.
  assert.equal(timelineTime(4, undefined, 3), 1)
  assert.equal(timelineTime(4, undefined), 4)
  assert.equal(timelineTime(-1, { duration: 6 }), 0)
})
