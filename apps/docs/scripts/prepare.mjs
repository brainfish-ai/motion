// Before `next dev` and `next build`: copy the fonts and models into public/,
// write every page as Markdown (public/docs/**.md), and write the llms.txt
// files, search index, sitemap and crawler rules. The static export serves
// them next to the HTML using https://motionsdk.dev as the canonical origin.

import { execFileSync } from "node:child_process"
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "esbuild"
import { codeToHtml } from "shiki"
import { staleReason } from "../lib/asset-index.mjs"
import { demos, liveExamples } from "../lib/demos.mjs"
import { allPages } from "../lib/markdown.mjs"
import * as startPage from "../lib/start.mjs"
import { categories, prompts, promptText, siteUrl as promptSite } from "../lib/prompts.mjs"
import { assertSceneBudget } from "../lib/scene-budget.mjs"
import { docsRoot, repoRoot } from "../lib/schema.mjs"
import { fetchStars } from "../public/api/github-stars.mjs"

const site = "https://motionsdk.dev"
const pub = path.join(docsRoot, "public")
const content = path.join(docsRoot, "content/docs")
// The live demos load text fonts on demand from /fonts/ (the player's default fontBase).
cpSync(path.join(repoRoot, "crates/motion-sdk-render/assets/fonts"), path.join(pub, "fonts"), { recursive: true })
// Demos load glTF models from /models/ (the physics hand), like the playground, which serves the same folder.
cpSync(path.join(repoRoot, "crates/motion-sdk-render/assets/models"), path.join(pub, "models"), { recursive: true })
// The asset library page shows each asset's committed thumbnail from /library/.
cpSync(path.join(repoRoot, "assets/library"), path.join(pub, "library"), { recursive: true, filter: (f) => !/\.(json|md)$/.test(f) })
// /assets searches data/asset-index.json, built from the library manifests.
const staleAssets = staleReason()
if (staleAssets) throw new Error(`${staleAssets}. Run \`npm run assets-index -w @motion-sdk/docs\` and commit the result.`)

// Website analytics client, tree-shaken (see lib/posthog-entry.mjs).
await build({
  entryPoints: [path.join(docsRoot, "lib/posthog-entry.mjs")],
  outfile: path.join(docsRoot, "lib/posthog.bundle.mjs"),
  bundle: true, minify: true, format: "esm", target: "es2020", platform: "browser", legalComments: "none", logLevel: "warning",
})

// The GitHub star count, fetched once per build and baked into the pages
// (lib/github-stars.ts). Without it the buttons show no number.
{
  const { stars, status } = await fetchStars()
  writeFileSync(path.join(docsRoot, "lib/github-stars.json"), `${JSON.stringify({ stars })}\n`)
  console.log(stars === null ? `prepare: GitHub star count unavailable (status ${status}); buttons show no number` : `prepare: GitHub star count ${stars}`)
}

const mdUrl = (url) => `${url === "/docs" ? "/docs/index" : url}.md`
const write = (rel, text) => {
  const file = path.join(pub, rel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

// Pages in sidebar order (each folder's meta.json).
const byUrl = new Map(allPages({ site }).map((p) => [p.url, p]))
const meta = (dir) => JSON.parse(readFileSync(path.join(content, dir, "meta.json"), "utf8"))
const sections = meta("").pages.map((name) => {
  if (name === "index") return { id: "start", title: "Get Started", pages: [byUrl.get("/docs")] }
  const m = meta(name)
  const pages = m.pages
    .filter((p) => !p.startsWith("---"))
    .map((p) => byUrl.get(p === "index" ? `/docs/${name}` : `/docs/${name}/${p}`))
    .filter(Boolean)
  return { id: name, title: m.title ?? name, pages }
})
const ordered = sections.flatMap((s) => s.pages)
const missing = [...byUrl.keys()].filter((u) => !ordered.some((p) => p.url === u))
if (missing.length) throw new Error(`pages missing from meta.json: ${missing.join(", ")}`)

for (const page of ordered) write(mdUrl(page.url), page.markdown)

// Keep code and link labels searchable without Markdown formatting or URLs.
const searchText = (markdown) => markdown
  .replace(/^\s*(`{3,}|~{3,}).*$/gm, "")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-+*]\s+|\d+\.\s+)/gm, "")
  .replace(/^\s*\|?[\s:|-]+\|\s*$/gm, "")
  .replace(/[`*_~|]/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 3000)
write("search-index.json", JSON.stringify(ordered.map((page) => ({
  title: page.title,
  url: page.url,
  description: page.description ?? "",
  text: searchText(page.markdown),
}))))

const xml = (value) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
})[char])
// Live demos: serialize each typed example in examples/ts (Node strips the
// types) to public/demos/<id>.json, next to its source as <id>.ts.txt. The
// /demos page fetches only the demo a reader opens. Film demos (`video`) play
// a committed MP4 instead: their scenes are over the live stage's budget.
// Cleared first so a removed demo's files are not served from a stale build.
rmSync(path.join(pub, "demos"), { recursive: true, force: true })
for (const demo of demos) {
  if (demo.video) continue
  const rel = demo.file ?? demo.id
  const file = path.join(repoRoot, "examples/ts", `${rel}.ts`)
  const mod = await import(pathToFileURL(file).href)
  const scene = mod.default ?? mod.scene
  if (!scene || typeof scene !== "object") throw new Error(`examples/ts/${rel}.ts has no default or \`scene\` export`)
  assertSceneBudget(demo.id, scene)
  write(`demos/${demo.id}.json`, JSON.stringify(scene))
  const code = readFileSync(file, "utf8").trimEnd() + "\n"
  write(`demos/${demo.id}.ts.txt`, code)
  // Pointer gaze (eyes that follow the pointer): examples may export `gaze`,
  // which the demo stage passes to @motion-sdk/core/gaze.
  if (mod.gaze && typeof mod.gaze === "object") write(`demos/${demo.id}.gaze.json`, JSON.stringify(mod.gaze))
  // Pointer follow and mood buttons (lib/live.ts): `pointer` and `actions` exports.
  if (mod.pointer && typeof mod.pointer === "object") write(`demos/${demo.id}.pointer.json`, JSON.stringify(mod.pointer))
  if (mod.actions && typeof mod.actions === "object") write(`demos/${demo.id}.actions.json`, JSON.stringify(mod.actions))
  // Multi-scene demos (e.g. inverted-physics): tabs that load sibling scenes.
  if (demo.scenes) {
    if (!mod.scenes || typeof mod.scenes !== "object") throw new Error(`examples/ts/${rel}.ts is a scenes demo but has no \`scenes\` export`)
    for (const entry of mod.scenes.list ?? []) {
      if (entry?.scene) assertSceneBudget(`${demo.id}/${entry.id}`, entry.scene)
    }
    write(`demos/${demo.id}.scenes.json`, JSON.stringify(mod.scenes))
  }
  // Lockstep triptych (lib/triptych.ts): the `triptych` export's panels and studio scene.
  if (demo.triptych) {
    if (!mod.triptych || typeof mod.triptych !== "object") throw new Error(`examples/ts/${rel}.ts is a triptych demo but has no \`triptych\` export`)
    write(`demos/${demo.id}.triptych.json`, JSON.stringify(mod.triptych))
  }
  // First-person walk (lib/walk.ts): the `walk` export.
  if (mod.walk && typeof mod.walk === "object") write(`demos/${demo.id}.walk.json`, JSON.stringify(mod.walk))
  // Films (film() from @motion-sdk/scene/film): the shot and beat strip reads the `timeline` export.
  if (demo.film) {
    if (!mod.timeline || typeof mod.timeline !== "object") throw new Error(`examples/ts/${demo.id}.ts is a film demo but has no \`timeline\` export`)
    write(`demos/${demo.id}.film.json`, JSON.stringify(mod.timeline))
  }
  // Highlighted like the docs' code blocks (same themes as lib/source.ts).
  write(`demos/${demo.id}.code.html`, await codeToHtml(code, {
    lang: "ts", themes: { light: "github-light-default", dark: "github-dark-default" }, defaultColor: false,
  }))
}

// Prompt library (/prompts): each prompt's reference scene (examples/ts/prompts)
// to public/prompts/<id>.json for the live preview, and the whole library as
// public/prompts.md so an agent can read it without the page.
for (const p of prompts) {
  const mod = await import(pathToFileURL(path.join(repoRoot, "examples/ts/prompts", `${p.id}.ts`)).href)
  const scene = mod.default ?? mod.scene
  if (!scene || typeof scene !== "object") throw new Error(`examples/ts/prompts/${p.id}.ts has no default or \`scene\` export`)
  assertSceneBudget(p.id, scene)
  write(`prompts/${p.id}.json`, JSON.stringify(scene))
}
write("prompts.md", `# Motion SDK prompt library\n\nCopy-paste prompts that make an agent build a scene with @motion-sdk/scene. Browse them at ${promptSite}/prompts.\n\n${categories.map((c) => `## ${c.title}\n\n${c.blurb}\n\n${prompts.filter((p) => p.category === c.id).map((p) => `### ${p.title}\n\n${p.summary}\n\n${promptSite}/prompts#${p.id}\n\n\`\`\`text\n${promptText(p)}\n\`\`\``).join("\n\n")}`).join("\n\n")}\n`)

// Live examples on docs pages (<LiveExample id="..." />): each module in
// examples/ts/live/ exports a scene and its `live` controls (lib/live.ts),
// written to public/live/<id>.json and <id>.live.json with highlighted source.
for (const id of liveExamples) {
  const file = path.join(repoRoot, "examples/ts/live", `${id}.ts`)
  const mod = await import(pathToFileURL(file).href)
  const scene = mod.default ?? mod.scene
  if (!scene || typeof scene !== "object") throw new Error(`examples/ts/live/${id}.ts has no default or \`scene\` export`)
  write(`live/${id}.json`, JSON.stringify(scene))
  write(`live/${id}.live.json`, JSON.stringify(mod.live ?? {}))
  const code = readFileSync(file, "utf8").trimEnd() + "\n"
  write(`live/${id}.html`, await codeToHtml(code, {
    lang: "ts", themes: { light: "github-light-default", dark: "github-dark-default" }, defaultColor: false,
  }))
}

// /start: the 5-minute path as Markdown, from the same text the page renders.
const fence = (lang, code) => `\`\`\`${lang}\n${code}\n\`\`\``
write("start.md", `# ${startPage.startTitle}\n\n${startPage.startDescription} Every command below was run as written in a fresh project. Needs Node 24 and Rust (cargo); rendering needs a GPU or Mesa lavapipe.\n\nPage: ${site}/start\n\n## 1. Install the packages\n\n${fence("bash", startPage.install)}\n\n${fence("json", startPage.tsconfig)}\n\n## 2. Write a scene\n\nSave examples/ts/learn/start.ts from the repository as scene.ts:\n\n${fence("ts", readFileSync(path.join(repoRoot, "examples/ts/learn/start.ts"), "utf8").trim())}\n\n## 3. Check and build it\n\n${fence("bash", startPage.build)}\n\n## 4. Render a frame and a video\n\n${fence("bash", startPage.cli)}\n\n${fence("text", startPage.cliOutput)}\n\n## 5. Play it in the browser\n\n${fence("html", startPage.html)}\n\n${fence("ts", startPage.main)}\n\n${fence("bash", startPage.browser)}\n\n## 6. Have your agent do it\n\n${fence("bash", startPage.skills)}\n\n${fence("bash", startPage.mcp)}\n\n${fence("text", startPage.prompt)}\n`)

// <lastmod> is the last commit that touched a page's sources (YYYY-MM-DD),
// so search engines and IndexNow recrawl what changed. Without git history
// (a shallow or missing checkout) it falls back to the build date.
const buildDate = new Date().toISOString().slice(0, 10)
const lastModified = (...files) => {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", ...files], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : buildDate
  } catch {
    return buildDate
  }
}
const app = (rel) => path.join(docsRoot, rel)
const entries = [
  { url: "/", lastmod: lastModified(app("app/page.tsx"), app("components/home-demo.tsx"), app("components/home-gallery.tsx")) },
  { url: "/demos", lastmod: lastModified(app("app/demos"), app("lib/demos.mjs")) },
  ...demos.map((demo) => ({ url: `/demos/${demo.id}`, lastmod: lastModified(app("app/demos"), app("lib/demos.mjs"), path.join(repoRoot, "examples/ts", `${demo.file ?? demo.id}.ts`), ...(demo.video ? [path.join(docsRoot, "public", demo.video.src)] : [])) })),
  { url: "/assets", lastmod: lastModified(app("app/assets"), app("components/asset-browser.tsx"), app("data/asset-index.json")) },
  { url: "/prompts", lastmod: lastModified(app("app/prompts"), app("lib/prompts.mjs"), path.join(repoRoot, "examples/ts/prompts")) },
  { url: "/start", lastmod: lastModified(app("app/start"), app("lib/start.mjs"), path.join(repoRoot, "examples/ts/learn/start.ts")) },
  ...ordered.map((page) => ({ url: page.url, lastmod: lastModified(page.file) })),
]
const urls = entries.map((e) => e.url)
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map((e) => `  <url><loc>${xml(`${site}${e.url}`)}</loc><lastmod>${e.lastmod}</lastmod></url>`).join("\n")}\n</urlset>\n`)
write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`)

const intro = [
  "# Motion SDK",
  "",
  "> Motion SDK is an agent-first motion graphics SDK built with Rust and WebGPU. Agents create JSON scenes, validate them with structured errors, apply incremental patches, and render in the browser, natively, or headlessly to MP4.",
  "",
  "Write scenes in TypeScript with `@motion-sdk/scene` (types generated from the spec, typed helpers, path-checked patches; see the TypeScript SDK page) and check them with `tsc` and `validate()` from `@motion-sdk/core/validate`.",
  "",
  "Agent Skills: `npx skills add brainfish-ai/motion` installs the Motion SDK skills (overview, product showcase, data viz, slides, physics, splats and worlds, web embed, three.js, Remotion and HyperFrames migration, camera, look-dev, motion, export, debugging) for Claude Code, Cursor, Codex and other agents. See https://motionsdk.dev/docs/agents/skills.md.",
  "",
  "Start with https://motionsdk.dev/llms.txt to discover pages. Read a page as Markdown by adding `.md` to its URL (`/docs` is `/docs/index.md`). `/llms-full.txt` has every page in one file. `/prompts.md` has copy-paste prompts for building scenes. `/start.md` is the 5-minute path from install to a rendered frame. The Learn section (`/docs/learn`) has in-depth tutorials and explainers.",
  "",
].join("\n")
const index = sections
  .map((s) => [`## ${s.title}`, "", ...s.pages.map((p) => `- [${p.title}](${site}${mdUrl(p.url)})${p.description ? `: ${p.description}` : ""}`)].join("\n"))
  .join("\n\n")
write("llms.txt", `${intro}\n${index}\n`)
write("llms-full.txt", `${intro}\n${ordered.map((p) => p.markdown.trim()).join("\n\n---\n\n")}\n`)
for (const s of sections) {
  if (s.id === "start") continue
  write(`docs/${s.id}/llms.txt`, `# Motion SDK: ${s.title}\n\n${s.pages.map((p) => p.markdown.trim()).join("\n\n---\n\n")}\n`)
}
console.log(`prepare: wrote ${ordered.length} Markdown pages and llms.txt (${sections.length} sections), ${ordered.length} search entries, sitemap.xml (${urls.length} URLs), and robots.txt`)
