// Renders a small looping poster for every live demo into
// public/renders/demos/ with our own CLI: a GIF, or an animated WebP when the
// demo's `poster` ends in .webp (the CLI writes GIF, so ffmpeg converts it). Run
// prepare first (it writes public/demos/<id>.json and copies the models), then:
//   MOTION_SDK=target/release/motion-sdk npm run render-demos -w @motion-sdk/docs [id...]

import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { demos } from "../lib/demos.mjs"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

// npm runs this from apps/docs, so a relative MOTION_SDK resolves against the repo root.
const env = process.env.MOTION_SDK
const bin = env && env.includes("/") ? path.resolve(repoRoot, env) : env ?? "motion-sdk"
const pub = path.join(docsRoot, "public")
const out = path.join(pub, "renders/demos")
mkdirSync(out, { recursive: true })

// Site-absolute model paths ("/models/hand.glb") are URLs on the website; the
// CLI reads files, so point them at the copies in public/.
function sceneFile(id) {
  const file = path.join(pub, "demos", `${id}.json`)
  const json = readFileSync(file, "utf8")
  if (!/"src"\s*:\s*"\/(?!\/)/.test(json)) return file
  const fixed = json.replace(/("src"\s*:\s*")\/(?!\/)/g, (_m, head) => `${head}${pub}/`)
  const tmp = path.join(tmpdir(), `motion-demo-${id}.json`)
  writeFileSync(tmp, fixed)
  return tmp
}

const only = process.argv.slice(2)
const failed = []
for (const demo of demos) {
  if (only.length && !only.includes(demo.id)) continue
  const [start, seconds] = demo.gif ?? [0, 4]
  const scene = sceneFile(demo.id)
  try {
    const webp = demo.poster.endsWith(".webp")
    const gif = path.join(webp ? tmpdir() : out, `${demo.id}.gif`)
    execFileSync(bin, ["render", scene, "--preset", "x_gif",
      "--width", "384", "--height", "216", "--fps", "10", "--start", String(start), "--duration", String(seconds),
      "--no-loop-check", "-o", gif], { stdio: "inherit" })
    if (webp) {
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", gif, "-c:v", "libwebp_anim", "-lossless", "0",
        "-q:v", String(demo.webp_quality ?? 60), "-compression_level", "6", "-loop", "0", path.join(out, `${demo.id}.webp`)], { stdio: "inherit" })
      unlinkSync(gif)
    }
    console.log(`ok ${demo.id}`)
  } catch {
    failed.push(demo.id)
  }
}
if (failed.length) { console.error(`failed: ${failed.join(", ")}`); process.exit(1) }
