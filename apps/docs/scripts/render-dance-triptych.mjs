// Renders the Bharatanatyam / Kalaripayattu triptych natively: the dressed
// dancer, the clay mannequin and the OpenPose figure, side by side at 16:9,
// from the same scene, clip and camera (lib/indian-dance-scene.ts). Each panel
// is a 640x1080 portrait render; ffmpeg stacks them to 1920x1080.
//
//   MOTION_SDK=target/release/motion-sdk node --experimental-strip-types apps/docs/scripts/render-dance-triptych.mjs bharatanatyam
//     --poster         write the /demos card poster (renders/demos/<id>.webp, 768x432) at --t (default 3.4)
//     --mp4 out.mp4    write the 16:9 launch video (--fps 30, --duration 7.2, --start 0)
//     --png out.png    write one full-size 1920x1080 frame at --t
//     --labels         burn the panel labels in (drawtext; off by default)
//     --bot depth      mannequin pass: clay (default), depth or normal
//
// The scene JSON is written next to the dancer files (public/showcase/indian-dance/)
// because the CLI resolves model and .bvh paths against the scene file; it is
// removed afterwards.

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"
import { buildIndianDanceScene, triptychFor } from "../lib/indian-dance-scene.ts"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    poster: { type: "boolean" },
    mp4: { type: "string" },
    png: { type: "string" },
    labels: { type: "boolean" },
    bot: { type: "string", default: "clay" },
    t: { type: "string", default: "3.4" },
    fps: { type: "string", default: "30" },
    start: { type: "string", default: "0" },
    duration: { type: "string", default: "7.2" },
  },
})
const styles = positionals.length ? positionals : ["bharatanatyam", "kalaripayattu"]
const env = process.env.MOTION_SDK
const bin = env && env.includes("/") ? path.resolve(repoRoot, env) : env ?? "motion-sdk"
const pub = path.join(docsRoot, "public")
const dir = path.join(pub, "showcase/indian-dance")
const [W, H] = [640, 1080]
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"] })
const font = path.join(repoRoot, "node_modules/geist/dist/fonts/geist-sans/Geist-Medium.ttf")

function labelFilter(label, input, output) {
  const text = label.toUpperCase().replace(/[:\\']/g, (c) => `\\${c}`)
  return `[${input}]drawtext=fontfile='${font}':text='${text}':fontsize=22:fontcolor=white@0.92:x=(w-tw)/2:y=h-th-38:box=1:boxcolor=black@0.42:boxborderw=10[${output}]`
}

for (const style of styles) {
  const opts = { assetBase: ".", canvas: { width: W, height: H } }
  const tri = triptychFor(style, opts)
  const human = path.join(dir, `.render-${style}-human.json`)
  const studio = path.join(dir, `.render-${style}-studio.json`)
  writeFileSync(human, JSON.stringify(buildIndianDanceScene(style, "human", opts)))
  writeFileSync(studio, JSON.stringify(tri.studio))
  const tmp = mkdtempSync(path.join(tmpdir(), `triptych-${style}-`))
  const bot = values.bot === "clay" ? "clay" : values.bot
  const labels = tri.panels.map((p) => (p.views ? `${p.label} · ${p.views.find((v) => v.view === bot)?.label ?? bot}` : p.label))
  try {
    const stack = (inputs, out, extra) => {
      const chains = values.labels ? inputs.map((_, i) => labelFilter(labels[i], `${i}:v`, `l${i}`)) : []
      const tags = inputs.map((_, i) => (values.labels ? `[l${i}]` : `[${i}:v]`)).join("")
      const graph = [...chains, `${tags}hstack=inputs=3[v]`].join(";")
      run("ffmpeg", ["-loglevel", "error", "-y", ...inputs.flatMap((f) => ["-i", f]), "-filter_complex", graph, "-map", "[v]", ...extra, out])
    }
    const frame = (t, out) => {
      run(bin, ["render", human, "-t", String(t), "-o", path.join(tmp, "human.png")])
      run(bin, ["render", studio, "-t", String(t), "--controlnet", `${bot},pose`, "-o", path.join(tmp, "studio.png")])
      stack([path.join(tmp, "human.png"), path.join(tmp, `studio_${bot}.png`), path.join(tmp, "studio_pose.png")], out, [])
    }
    if (values.poster) {
      const full = path.join(tmp, "full.png")
      frame(Number(values.t), full)
      mkdirSync(path.join(pub, "renders/demos"), { recursive: true })
      run("ffmpeg", ["-loglevel", "error", "-y", "-i", full, "-vf", "scale=768:432:flags=lanczos", "-c:v", "libwebp", "-quality", "88", "-compression_level", "6",
        path.join(pub, "renders/demos", `${style}.webp`)])
      console.log(`ok ${style} poster`)
    }
    if (values.png) {
      frame(Number(values.t), path.resolve(values.png.replace("{style}", style)))
      console.log(`ok ${style} png`)
    }
    if (values.mp4) {
      const fps = Number(values.fps)
      const frames = Math.round(Number(values.duration) * fps)
      for (const kind of ["human", bot, "pose"]) mkdirSync(path.join(tmp, kind))
      for (let i = 0; i < frames; i++) {
        const t = (Number(values.start) + i / fps).toFixed(5)
        const n = String(i).padStart(5, "0")
        run(bin, ["render", human, "-t", t, "-o", path.join(tmp, "human", `${n}.png`)])
        run(bin, ["render", studio, "-t", t, "--controlnet", `${bot},pose`, "-o", path.join(tmp, `s${n}.png`)])
        execFileSync("mv", [path.join(tmp, `s${n}_${bot}.png`), path.join(tmp, bot, `${n}.png`)])
        execFileSync("mv", [path.join(tmp, `s${n}_pose.png`), path.join(tmp, "pose", `${n}.png`)])
        if (i % fps === 0) console.log(`${style} ${i}/${frames}`)
      }
      const seq = (kind) => path.join(tmp, kind, "%05d.png")
      const out = path.resolve(values.mp4.replace("{style}", style))
      run("ffmpeg", ["-loglevel", "error", "-y", ...[seq("human"), seq(bot), seq("pose")].flatMap((f) => ["-framerate", String(fps), "-i", f]),
        "-filter_complex", [...(values.labels ? [0, 1, 2].map((i) => labelFilter(labels[i], `${i}:v`, `l${i}`)) : []),
          `${values.labels ? "[l0][l1][l2]" : "[0:v][1:v][2:v]"}hstack=inputs=3,format=yuv420p[v]`].join(";"),
        "-map", "[v]", "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-movflags", "+faststart", "-r", String(fps), out])
      console.log(`ok ${style} -> ${out}`)
    }
  } finally {
    for (const f of [human, studio]) if (existsSync(f)) unlinkSync(f)
    rmSync(tmp, { recursive: true, force: true })
  }
}
