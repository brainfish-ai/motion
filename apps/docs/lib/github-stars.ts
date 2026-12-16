import { readFileSync } from "node:fs"
import path from "node:path"
import { docsRoot } from "./schema.mjs"

// Server only. scripts/prepare.mjs writes lib/github-stars.json once per build;
// null (no number shown) when GitHub didn't answer or the file is missing.
export function buildStars(): number | null {
  try {
    const { stars } = JSON.parse(readFileSync(path.join(docsRoot, "lib/github-stars.json"), "utf8"))
    return Number.isInteger(stars) && stars >= 0 ? stars : null
  } catch {
    return null
  }
}
