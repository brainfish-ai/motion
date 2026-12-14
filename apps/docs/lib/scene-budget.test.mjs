import { test } from "node:test"
import assert from "node:assert/strict"
import { assertSceneBudget, sceneBudget } from "./scene-budget.mjs"

const mat = (maps) => Object.fromEntries(maps.map((m) => [m, { texture: "t" }]))

test("counts one slot per material and texture map", () => {
  const scene = { materials: { a: { color: "#fff", map: { texture: "t" } }, b: mat(["map", "normal_map"]), c: { roughness: 1 } } }
  assert.deepEqual(sceneBudget(scene), { materials: 3, slots: 3, drawNodes: 0, instances: 0, instancedNodes: 0 })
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

test("allows dense crowds via GPU instancing while capping un-instanced draw nodes", () => {
  const instanced = {
    materials: { body: { color: "#fff" } },
    nodes: {
      cyclists: {
        mesh: { primitive: "sphere" },
        material: "body",
        instances: { list: Array.from({ length: 200 }, (_, i) => ({ position: [i, 0, 0], color: "#ff4422" })) },
      },
    },
  }
  const b = sceneBudget(instanced)
  assert.equal(b.drawNodes, 1)
  assert.equal(b.instancedNodes, 1)
  assert.equal(b.instances, 200)
  assert.doesNotThrow(() => assertSceneBudget("crowd", instanced))

  const tooManyNodes = {
    materials: { m: { color: "#fff" } },
    nodes: Object.fromEntries(Array.from({ length: 1201 }, (_, i) => [`n${i}`, { mesh: { primitive: "box" }, material: "m" }])),
  }
  assert.throws(() => assertSceneBudget("uninstanced", tooManyNodes), /1201 mesh\/shape draw nodes/)
})
