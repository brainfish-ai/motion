// Drift check for the prompt library (run in CI by `npm run check -w @motion-sdk/docs`).
// Every prompt in lib/prompts.mjs must have a reference scene in
// examples/ts/prompts/<id>.ts that the engine validates with no issues at all
// (warnings count), within the renderer's material budget, and whose canvas
// matches the prompt's aspect ratio. Needs the authoring wasm
// (scripts/build-wasm.sh), like the live demos.
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { formatIssues, validate } from "@motion-sdk/core/validate"
import { categories, promptText, prompts, shareText } from "../lib/prompts.mjs"
import { startingOverlaps } from "../lib/body-overlap.mjs"
import { assertSceneBudget } from "../lib/scene-budget.mjs"
import { repoRoot } from "../lib/schema.mjs"

const problems = []
const skipped = []
const fail = (msg) => problems.push(msg)
const dir = path.join(repoRoot, "examples/ts/prompts")

const ids = new Set()
for (const p of prompts) {
  if (ids.has(p.id)) fail(`duplicate prompt id ${p.id}`)
  ids.add(p.id)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.id)) fail(`${p.id}: ids are lowercase kebab-case (they are URL anchors)`)
  if (!categories.some((c) => c.id === p.category)) fail(`${p.id}: unknown category ${p.category}`)
  for (const f of ["title", "summary", "result"]) if (!p[f]?.trim()) fail(`${p.id}: missing ${f}`)
  if (!p.brief?.scene?.trim()) fail(`${p.id}: brief.scene is required`)
  if (!(p.features?.length > 0)) fail(`${p.id}: list the features it uses`)
  const text = promptText(p)
  if (!text.includes("@motion-sdk/scene")) fail(`${p.id}: the prompt must tell the agent to use @motion-sdk/scene`)
  // The repo carries no social handles: a bare @name that is not an npm scope.
  for (const s of [text, shareText(p), p.summary, p.result]) {
    if (/(^|[\s(])@(?!motion-sdk\b)[A-Za-z0-9_]{2,}/.test(s)) fail(`${p.id}: contains an @handle`)
  }
  const file = path.join(dir, `${p.id}.ts`)
  if (!existsSync(file)) { fail(`${p.id}: missing reference scene examples/ts/prompts/${p.id}.ts`); continue }
  const mod = await import(pathToFileURL(file).href)
  const scene = mod.default
  if (!scene || typeof scene !== "object") { fail(`${p.id}: examples/ts/prompts/${p.id}.ts has no default export`); continue }
  try { assertSceneBudget(p.id, scene) } catch (e) { fail(e.message) }
  for (const o of startingOverlaps(scene).slice(0, 3)) fail(`${p.id}: ${o.a} starts ${o.depth.toFixed(2)} m inside ${o.b}; baked bodies that overlap at t = 0 are thrown apart`)
  const { width, height } = scene.canvas ?? {}
  if (!(width > 0 && height > 0)) fail(`${p.id}: set canvas width and height`)
  else if (Math.abs(width / height - p.aspect) > 0.01) fail(`${p.id}: canvas is ${width}x${height} but the prompt says aspect ${p.aspect.toFixed(3)}`)
  if (p.validate === "cli") {
    // The authoring wasm behind validate() does not know splats; the CLI does.
    const bin = process.env.MOTION_SDK_BIN
    if (!bin) { skipped.push(p.id); continue }
    const out = path.join(mkdtempSync(path.join(tmpdir(), "prompt-")), `${p.id}.json`)
    writeFileSync(out, JSON.stringify(scene))
    const run = spawnSync(bin, ["validate", out, "--final"], { encoding: "utf8" })
    if (run.status !== 0 || /^(warning|error)/m.test(run.stdout + run.stderr)) fail(`${p.id}: motion-sdk validate reported issues:\n${run.stdout}${run.stderr}`)
    continue
  }
  const report = await validate(scene, { final: true })
  if (report.issues.length) fail(`${p.id}: the reference scene has validator issues:\n${formatIssues(report)}`)
}
for (const f of readdirSync(dir)) {
  if (f.endsWith(".ts") && !f.startsWith("_") && !ids.has(f.slice(0, -3))) fail(`examples/ts/prompts/${f} is not listed in lib/prompts.mjs`)
}

if (problems.length) {
  console.error(`Prompt library check failed:\n- ${problems.join("\n- ")}`)
  process.exit(1)
}
console.log(`Prompt library: ${prompts.length} prompts in ${categories.length} categories, ${prompts.length - skipped.length} reference scenes validate clean.${skipped.length ? ` Skipped without MOTION_SDK_BIN (the CLI validates splats): ${skipped.join(", ")}.` : ""}`)
