// Renders a small looping GIF poster for every live demo into
// public/renders/demos/<id>.gif with our own CLI. Run prepare first (it writes
// public/demos/<id>.json), then:
//   MOTION_SDK=target/release/motion-sdk npm run render-demos -w @motion-sdk/docs [id...]

import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import path from "node:path"
import { demos } from "../lib/demos.mjs"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

// npm runs this from apps/docs, so a relative MOTION_SDK resolves against the repo root.
const env = process.env.MOTION_SDK
const bin = env && env.includes("/") ? path.resolve(repoRoot, env) : env ?? "motion-sdk"
const out = path.join(docsRoot, "public/renders/demos")
mkdirSync(out, { recursive: true })

const only = process.argv.slice(2)
const failed = []
for (const demo of demos) {
  if (only.length && !only.includes(demo.id)) continue
  const [start, seconds] = demo.gif ?? [0, 4]
  try {
    execFileSync(bin, ["render", path.join(docsRoot, "public/demos", `${demo.id}.json`), "--preset", "x_gif",
      "--width", "384", "--height", "216", "--fps", "10", "--start", String(start), "--duration", String(seconds),
      "--no-loop-check", "-o", path.join(out, `${demo.id}.gif`)], { stdio: "inherit" })
    console.log(`ok ${demo.id}`)
  } catch {
    failed.push(demo.id)
  }
}
if (failed.length) { console.error(`failed: ${failed.join(", ")}`); process.exit(1) }
