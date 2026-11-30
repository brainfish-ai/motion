// Rewrite apps/docs/examples/*.json in the compact style the site shows.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { formatJson } from "../lib/json.mjs"

const dir = path.join(import.meta.dirname, "../examples")
const check = process.argv.includes("--check")
let bad = 0
for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
  const file = path.join(dir, name)
  const text = readFileSync(file, "utf8")
  const out = formatJson(JSON.parse(text)) + "\n"
  if (out === text) continue
  if (check) {
    console.error(`${name} is not formatted (run npm run format-examples -w @motion-sdk/docs)`)
    bad++
  } else writeFileSync(file, out)
}
process.exit(bad ? 1 : 0)
