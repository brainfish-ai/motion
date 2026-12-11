// Writes data/asset-index.json (the /assets search index) from the library
// manifests. `--check` exits non-zero when the committed index is stale.

import { writeFileSync } from "node:fs"
import path from "node:path"
import { buildAssetIndex, indexFile, serializeIndex, staleReason } from "../lib/asset-index.mjs"
import { repoRoot } from "../lib/schema.mjs"

if (process.argv.includes("--check")) {
  const reason = staleReason()
  if (reason) {
    console.error(`${reason}.\nRun \`npm run assets-index -w @motion-sdk/docs\` and commit the result.`)
    process.exit(1)
  }
  console.log(`${path.relative(repoRoot, indexFile)} is up to date`)
} else {
  const index = buildAssetIndex()
  writeFileSync(indexFile, serializeIndex(index))
  console.log(`wrote ${path.relative(repoRoot, indexFile)}: ${index.count} assets in ${index.categories.length} categories`)
}
