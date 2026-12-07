import { test } from "node:test"
import assert from "node:assert/strict"
import { assertSceneBudget, sceneBudget } from "./scene-budget.mjs"

const mat = (maps) => Object.fromEntries(maps.map((m) => [m, { texture: "t" }]))

test("counts one slot per material and texture map", () => {
  const scene = { materials: { a: { color: "#fff", map: { texture: "t" } }, b: mat(["map", "normal_map"]), c: { roughness: 1 } } }
  assert.deepEqual(sceneBudget(scene), { materials: 3, slots: 3 })
})

test("refuses a scene past 64 slots instead of letting maps render white", () => {
  const materials = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`m${i}`, { map: { texture: "t" } }]))
  assert.throws(() => assertSceneBudget("big", { materials }), /65 texture slots/)
  delete materials.m0
  assert.doesNotThrow(() => assertSceneBudget("ok", { materials }))
})

test("refuses more than 128 materials", () => {
  const materials = Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`m${i}`, { color: "#fff" }]))
  assert.throws(() => assertSceneBudget("many", { materials }), /129 materials/)
})
