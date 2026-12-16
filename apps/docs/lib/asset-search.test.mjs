import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { indexFile } from "./asset-index.mjs"
import { bytesLabel, prepareIndex, readQuery, searchAssets, sizeLabel, snippets, terms, writeQuery } from "./asset-search.mjs"

const index = JSON.parse(readFileSync(indexFile, "utf8"))
const titles = Object.fromEntries(index.categories.map((c) => [c.id, c.title]))
const prepared = prepareIndex(index.assets, titles)
const ids = (q, c) => searchAssets(prepared, q, c).map((a) => a.id)

test("an empty query lists everything in catalogue order", () => {
  assert.deepEqual(ids(""), index.assets.map((a) => a.id))
  assert.equal(ids("", "materials").length, index.categories.find((c) => c.id === "materials").count)
})

test("brick ranks things with brick in the id first", () => {
  const found = ids("brick")
  const top = found.slice(0, 4)
  assert.ok(top.every((id) => id.includes("brick")), top.join(", "))
  assert.ok(top.includes("materials/brick-red") && top.includes("materials/brick-yellow"), top.join(", "))
})

test("terms are ANDed and match id, name, category, tags and description", () => {
  assert.equal(ids("brick red")[0], "materials/brick-red")
  assert.ok(!ids("brick red").includes("materials/brick-yellow"))
  assert.ok(ids("materials/brick-red")[0] === "materials/brick-red")
  assert.ok(ids("Red Brick").includes("materials/brick-red"), "name, any case")
  assert.ok(ids("victorian").includes("materials/brick-red"), "tag")
  assert.ok(ids("mortar").includes("materials/brick-red"), "description")
  assert.ok(ids("effects").every((id) => id.startsWith("fx/")), "category title")
  assert.ok(ids("hdri").every((id) => id.startsWith("skies/hdri-")), "kind and id")
  assert.deepEqual(ids("brick zzzz"), [])
  assert.deepEqual(ids("brick", "street").filter((id) => id.startsWith("materials/")), [])
})

test("the URL query round-trips and drops unknown categories", () => {
  const cats = index.categories.map((c) => c.id)
  assert.equal(writeQuery({ q: " brick ", category: "materials" }), "?q=brick&category=materials")
  assert.equal(writeQuery({}), "")
  assert.deepEqual(readQuery("?q=brick&category=materials&asset=materials%2Fbrick-red", cats), { q: "brick", category: "materials", asset: "materials/brick-red" })
  assert.equal(readQuery("?category=nope", cats).category, "")
  assert.deepEqual(terms("  Brick,  RED "), ["brick", "red"])
})

test("snippets and labels", () => {
  const brick = index.assets.find((a) => a.id === "materials/brick-red")
  assert.equal(snippets(brick).inline, '"material": "materials/brick-red"')
  assert.match(snippets(brick).ts, /material: "materials\/brick-red"/)
  assert.equal(sizeLabel(brick), "1.15 × 1.15 m per repeat")
  const bench = index.assets.find((a) => a.kind === "model")
  assert.equal(snippets(bench).inline, `"asset": "${bench.id}"`)
  assert.doesNotThrow(() => JSON.parse(snippets(bench).json))
  assert.doesNotThrow(() => JSON.parse(snippets(brick).json))
  assert.match(sizeLabel(bench), /m \(w × h × d\)$/)
  assert.equal(bytesLabel(376188), "367 KB")
  assert.equal(bytesLabel(5451493), "5.2 MB")
})
