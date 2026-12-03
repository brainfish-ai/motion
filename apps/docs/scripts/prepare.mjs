// Before `next dev` and `next build`: copy the benchmark stills into public/,
// write every page as Markdown (public/docs/**.md), and write the llms.txt
// files. The static export serves them next to the HTML.
//
// Set DOCS_URL (e.g. https://motion-sdk.dev) to make llms.txt links absolute.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { allPages } from "../lib/markdown.mjs"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

const site = (process.env.DOCS_URL ?? "").replace(/\/$/, "")
const pub = path.join(docsRoot, "public")
const content = path.join(docsRoot, "content/docs")
const bench = path.join(repoRoot, "assets/benchmarks")
if (existsSync(bench)) cpSync(bench, path.join(pub, "benchmarks"), { recursive: true })
// The img2scene plugin's demo sheets, for the Plugins guide.
const img2scene = path.join(repoRoot, "packages/plugin-img2scene/demos")
for (const demo of ["mug", "desk-lamp"]) {
  const sheets = path.join(img2scene, demo, "sheets")
  if (existsSync(sheets)) cpSync(sheets, path.join(pub, "plugins/img2scene", demo), { recursive: true })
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

const intro = [
  "# Motion SDK",
  "",
  "> An agent-native Rust/WebGPU alternative to Three.js. Scenes are JSON, streamed as patches, validated with structured errors, and rendered the same way every time in the browser, natively or headless to MP4.",
  "",
  "Write scenes in TypeScript with `@motion-sdk/scene` (types generated from the spec, typed helpers, path-checked patches; see the TypeScript SDK page) and check them with `tsc` and `validate()` from `@motion-sdk/core/validate`.",
  "",
  "Read a page as Markdown by adding `.md` to its URL. `/llms-full.txt` has every page in one file.",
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
// robots.txt and sitemap.xml. Sitemap URLs are absolute only when DOCS_URL is set.
write("robots.txt", `User-agent: *\nAllow: /\n${site ? `\nSitemap: ${site}/sitemap.xml\n` : ""}`)
const urls = ["/", ...ordered.map((p) => p.url)]
write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${site}${u}</loc></url>`)
    .join("\n")}\n</urlset>\n`
)
console.log(`prepare: wrote ${ordered.length} Markdown pages and llms.txt (${sections.length} sections)`)
