import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { test } from "node:test"
import { buildAssetIndex, indexFile, serializeIndex, staleReason } from "./asset-index.mjs"

const index = JSON.parse(readFileSync(indexFile, "utf8"))

test("the committed index matches the manifests", () => {
  assert.equal(staleReason(), null)
  assert.equal(index.count, index.assets.length)
  assert.ok(index.assets.every((a) => a.thumb && a.licence && a.sha256), "every entry has a thumbnail, licence and sha256")
})

test("a manifest change makes the index stale", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "assets-"))
  mkdirSync(path.join(dir, "street"))
  const m = { id: "street/test-bench", name: "Bench", category: "street", kind: "model", description: "A bench.", tags: ["bench"], licence: "MIT OR Apache-2.0", source: { procedural: { generator: "bench" } }, build: { sha256: "ab", bytes: 10, size: [1, 1, 1], thumbnail: { file: "test-bench.png" } } }
  writeFileSync(path.join(dir, "street/test-bench.asset.json"), JSON.stringify(m))
  const file = path.join(dir, "index.json")
  writeFileSync(file, serializeIndex(buildAssetIndex(dir)))
  assert.equal(staleReason(dir, file), null)
  writeFileSync(path.join(dir, "street/test-bench.asset.json"), JSON.stringify({ ...m, tags: ["bench", "seat"] }))
  assert.match(staleReason(dir, file), /out of date/)
  writeFileSync(path.join(dir, "street/other.asset.json"), JSON.stringify({ ...m, id: "street/other" }))
  assert.match(staleReason(dir, file), /missing street\/other/)
})
