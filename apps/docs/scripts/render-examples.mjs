// Renders every example in examples/ with our own CLI into public/renders/:
// a 640x360 JPEG still, or a small GIF for examples whose point is motion.
// Run it after changing an example:
//   MOTION_SDK=target/release/motion-sdk npm run renders -w @motion-sdk/docs [name...]

import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, rmSync } from "node:fs"
import path from "node:path"
import { docsRoot } from "../lib/schema.mjs"

const bin = process.env.MOTION_SDK ?? "motion-sdk"
const out = path.join(docsRoot, "public/renders")
mkdirSync(out, { recursive: true })

// Time of the still, or a GIF's [start, seconds].
const stills = { flood: 2.5, shots: 1, text: 2.5, physics: 1.6, paths: 2, particles: 2, "node-lights": 1.5, water: 1, export: 1 }
const gifs = { "dynamic-text": [0, 3], easing: [0, 3], timeline: [0, 3], models: [0, 3], "state-machines": null, "image-mesh": [0, 3] }

const only = process.argv.slice(2)
for (const file of readdirSync(path.join(docsRoot, "examples")).filter((f) => f.endsWith(".json")).sort()) {
  const name = file.replace(/\.json$/, "")
  if (only.length && !only.includes(name)) continue
  const scene = path.join(docsRoot, "examples", file)
  if (gifs[name]) {
    const [start, duration] = gifs[name]
    execFileSync(bin, ["render", scene, "--preset", "x_gif", "--width", "320", "--height", "180", "--fps", "10",
      "--start", String(start), "--duration", String(duration), "--no-loop-check", "-o", path.join(out, `${name}.gif`)], { stdio: "inherit" })
  } else {
    const png = path.join(out, `${name}.png`)
    execFileSync(bin, ["render", scene, "-t", String(stills[name] ?? 0.5), "--width", "1280", "--height", "720", "-o", png], { stdio: "inherit" })
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", png, "-vf", "scale=640:-2", "-q:v", "4", path.join(out, `${name}.jpg`)])
    rmSync(png)
  }
}
