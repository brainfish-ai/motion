// Renders the Learn articles' scenes (examples/ts/learn/*.ts) with our own CLI
// into public/learn/: a JPEG still and a short MP4 per scene, plus a GIF for
// the CI loop. The Blender article's glTF is built first from
// examples/learn/blender/mug.py when Blender (or the bpy module) is available.
//
//   MOTION_SDK=target/release/motion-sdk node apps/docs/scripts/render-learn.mjs [name...]
//   BLENDER_PYTHON=/path/to/python-with-bpy (optional; default: `blender --background --python`)

import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

const bin = process.env.MOTION_SDK ?? "motion-sdk"
const out = path.join(docsRoot, "public/learn")
mkdirSync(out, { recursive: true })
const tmp = mkdtempSync(path.join(os.tmpdir(), "motion-learn-"))
const mug = path.join(out, "mug.glb")

// name: { still time, MP4 seconds (0: none), files it needs }
const jobs = {
  "product-scene": { still: 3.4, video: 4 },
  "blender-mug": { still: 2, video: 6, needs: "mug.glb" },
  "physics-dominoes": { still: 2.2, video: 5 },
  "splat-hut": { still: 3, video: 6 },
  "ci-loop": { still: 1.3, video: 4 },
  start: { still: 1.2, video: 4 },
}

if (!existsSync(mug) || process.env.REBUILD_GLB) {
  const script = path.join(repoRoot, "examples/learn/blender/mug.py")
  if (process.env.BLENDER_PYTHON) execFileSync(process.env.BLENDER_PYTHON, [script, mug], { stdio: "inherit" })
  else execFileSync("blender", ["--background", "--python", script, "--", mug], { stdio: "inherit" })
}

const only = process.argv.slice(2)
for (const [name, job] of Object.entries(jobs)) {
  if (only.length && !only.includes(name)) continue
  const mod = await import(pathToFileURL(path.join(repoRoot, "examples/ts/learn", `${name}.ts`)).href)
  const scene = path.join(tmp, `${name}.json`)
  writeFileSync(scene, JSON.stringify(mod.default ?? mod.scene))
  if (job.needs) copyFileSync(path.join(out, job.needs), path.join(tmp, job.needs))
  execFileSync(bin, ["validate", scene, "--final"], { stdio: "inherit" })
  const png = path.join(tmp, `${name}.png`)
  execFileSync(bin, ["render", scene, "-t", String(job.still), "--width", "1280", "--height", "720", "-o", png], { stdio: "inherit" })
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", png, "-q:v", "3", path.join(out, `${name}.jpg`)])
  if (job.video) {
    execFileSync(bin, ["render", scene, "--preset", "x_16x9", "--width", "960", "--height", "540", "--duration", String(job.video),
      "--no-loop-check", "-o", path.join(out, `${name}.mp4`)], { stdio: "inherit" })
  }
}
rmSync(tmp, { recursive: true, force: true })
