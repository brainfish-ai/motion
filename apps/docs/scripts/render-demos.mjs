// Renders a small looping GIF poster for every live demo into
// public/renders/demos/<id>.gif with our own CLI. Demos with a `still` time
// get a sharp WebP still at 2x the card size (768x432, or 900 tall at the demo's `aspect`) instead, so text and
// texture detail stay crisp on high-density screens (ffmpeg converts it). Run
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
  // Film demos ship their own MP4; their card poster is the film's first frame.
  if (demo.video) continue
  if (only.length && !only.includes(demo.id)) continue
  const [start, seconds] = demo.gif ?? [0, 4]
  const scene = sceneFile(demo.id)
  try {
    if (demo.still !== undefined) {
      // 2x the card height: 432 for 16:9, 900 for a portrait scene.
      const [w, h] = demo.aspect ? [Math.round(900 * demo.aspect), 900] : [768, 432]
      const png = path.join(tmpdir(), `motion-demo-${demo.id}.png`)
      execFileSync(bin, ["render", scene, "-t", String(demo.still), "--width", String(w), "--height", String(h), "-o", png], { stdio: "inherit" })
      execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-c:v", "libwebp", "-quality", "88", "-compression_level", "6",
        path.join(out, `${demo.id}.webp`)], { stdio: "inherit" })
      unlinkSync(png)
      console.log(`ok ${demo.id}`)
      continue
    }
    execFileSync(bin, ["render", scene, "--preset", "x_gif",
      "--width", "384", "--height", "216", "--fps", "10", "--start", String(start), "--duration", String(seconds),
      "--no-loop-check", "-o", path.join(out, `${demo.id}.gif`)], { stdio: "inherit" })
    console.log(`ok ${demo.id}`)
  } catch {
    failed.push(demo.id)
  }
}
if (failed.length) { console.error(`failed: ${failed.join(", ")}`); process.exit(1) }
