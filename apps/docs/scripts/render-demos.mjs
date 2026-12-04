// Renders a small looping GIF poster for every live demo into
// public/renders/demos/<id>.gif with our own CLI, and an MP4 clip for demos
// with `clip` (they need physics, which the browser bundles leave out). Run
// prepare first (it writes public/demos/<id>.json and copies the models), then:
//   MOTION_SDK=target/release/motion-sdk npm run render-demos -w @motion-sdk/docs [id...]

import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"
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
    execFileSync(bin, ["render", scene, "--preset", "x_gif",
      "--width", "384", "--height", "216", "--fps", "10", "--start", String(start), "--duration", String(seconds),
      "--no-loop-check", "-o", path.join(out, `${demo.id}.gif`)], { stdio: "inherit" })
    if (demo.clip) {
      const clip = path.join(pub, demo.clip)
      execFileSync(bin, ["render", scene, "--preset", "slide_16x9", "--format", "mp4",
        "--width", "960", "--height", "540", "--fps", "30", "--no-loop-check", "-o", clip], { stdio: "inherit" })
      // Shrink the committed clip about 7x when ffmpeg is on PATH (re-encode only; the frames are ours).
      try {
        const small = path.join(tmpdir(), `motion-demo-${demo.id}.mp4`)
        execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", clip, "-c:v", "libx264", "-preset", "slow", "-crf", "28",
          "-pix_fmt", "yuv420p", "-movflags", "+faststart", small], { stdio: "inherit" })
        copyFileSync(small, clip)
        unlinkSync(small)
      } catch { console.warn(`ffmpeg not available; ${demo.clip} keeps the CLI's OpenH264 encode`) }
    }
    console.log(`ok ${demo.id}`)
  } catch {
    failed.push(demo.id)
  }
}
if (failed.length) { console.error(`failed: ${failed.join(", ")}`); process.exit(1) }
