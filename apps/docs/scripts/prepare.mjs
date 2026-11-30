// Before `next dev` and `next build`: copy the benchmark stills into public/
// and write every page as Markdown (public/docs/**.md), which the static
// export serves next to the HTML.

import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { allPages } from "../lib/markdown.mjs"
import { docsRoot, repoRoot } from "../lib/schema.mjs"

const pub = path.join(docsRoot, "public")
const bench = path.join(repoRoot, "assets/benchmarks")
if (existsSync(bench)) cpSync(bench, path.join(pub, "benchmarks"), { recursive: true })

for (const page of allPages()) {
  const file = path.join(pub, `${page.url === "/docs" ? "/docs/index" : page.url}.md`)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, page.markdown)
}
console.log(`prepare: wrote ${allPages().length} Markdown pages`)
