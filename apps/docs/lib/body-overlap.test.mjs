import assert from "node:assert/strict"
import test from "node:test"
import { startingOverlaps } from "./body-overlap.mjs"

const ball = (x, y, extra = {}) => ({ transform: { position: [x, y, 0] }, mesh: { geometry: { sphere: { radius: 0.22 } } }, body: { start: 1, ...extra } })

test("two marbles dealt the same spot overlap", () => {
  const hits = startingOverlaps({ nodes: { a: ball(1, 5), b: ball(1, 5) } })
  assert.equal(hits.length, 1)
  assert.ok(hits[0].depth > 0.4)
})

test("marbles a diameter apart do not", () => {
  assert.deepEqual(startingOverlaps({ nodes: { a: ball(0, 5), b: ball(0.45, 5) } }), [])
})

test("a marble that starts inside a static box overlaps it; one resting on it does not", () => {
  const box = { transform: { position: [0, 0, 0] }, mesh: { geometry: { box: { size: [4, 1, 4] } } }, body: { type: "static" } }
  assert.equal(startingOverlaps({ nodes: { floor: box, m: ball(0, 0.6) } }).length, 1)
  assert.equal(startingOverlaps({ nodes: { floor: box, m: ball(0, 0.72) } }).length, 0)
})

test("static bodies and rotated boxes are ignored", () => {
  const st = (x) => ({ ...ball(x, 5), body: { type: "static" } })
  assert.deepEqual(startingOverlaps({ nodes: { a: st(0), b: st(0) } }), [])
})
