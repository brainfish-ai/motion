// Renders the poster for every prompt on /prompts with our own CLI: a still of
// examples/ts/prompts/<id>.ts at the prompt's `still` time, 720 px wide, as a
// WebP in public/renders/prompts/. Run it after changing a reference scene:
//   MOTION_SDK=target/release/motion-sdk npm run render-prompts -w @motion-sdk/docs [id...]

import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { prompts } from "../lib/prompts.mjs"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

const bin = process.env.MOTION_SDK ?? "motion-sdk"
const out = path.join(docsRoot, "public/renders/prompts")
mkdirSync(out, { recursive: true })
const work = mkdtempSync(path.join(tmpdir(), "prompt-posters-"))
const only = process.argv.slice(2)

for (const p of prompts) {
  if (only.length && !only.includes(p.id)) continue
  const mod = await import(pathToFileURL(path.join(repoRoot, "examples/ts/prompts", `${p.id}.ts`)).href)
  const json = path.join(work, `${p.id}.json`)
  const png = path.join(work, `${p.id}.png`)
  writeFileSync(json, JSON.stringify(mod.default))
  execFileSync(bin, ["render", json, "-t", String(p.still), "--width", "720", "-o", png], { stdio: "inherit" })
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", png, "-c:v", "libwebp", "-quality", "80", path.join(out, `${p.id}.webp`)])
}
rmSync(work, { recursive: true, force: true })
