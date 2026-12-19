import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, statSync } from "node:fs"
import path from "node:path"
import { demos } from "./demos.mjs"
import { docsRoot, repoRoot } from "./schema.mjs"

const nonEmpty = (file) => existsSync(file) && statSync(file).size > 0

test("demo ids are unique", () => {
  const ids = demos.map((d) => d.id)
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [])
})

// /demos/<id> advertises /og/demos/<id>.jpg (app/demos/[id]/page.tsx), so a
// missing card is a broken social preview, not just a missing thumbnail.
test("every demo's poster, sharing card and media are committed", () => {
  const missing = []
  for (const d of demos) {
    const files = [d.poster, `/og/demos/${d.id}.jpg`, d.video?.src, d.video?.poster, d.music].filter(Boolean)
    for (const f of files) if (!nonEmpty(path.join(docsRoot, "public", f))) missing.push(`${d.id}: ${f}`)
  }
  assert.deepEqual(missing, [], "run `node scripts/og-site.mjs <id>` for missing sharing cards")
})

test("every live demo has its typed scene in examples/ts", () => {
  const missing = demos.filter((d) => !d.video && !nonEmpty(path.join(repoRoot, "examples/ts", `${d.file ?? d.id}.ts`))).map((d) => d.id)
  assert.deepEqual(missing, [])
})
