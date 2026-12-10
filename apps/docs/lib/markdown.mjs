// Every docs page as plain Markdown, for agents: `/docs/<page>.md`,
// `/llms.txt` and `/llms-full.txt`. The MDX components become Markdown:
// `<SchemaTable>` a property table from the schema, `<Example>` the typed
// TypeScript scene and a link to its render, `<Cards>` a list of links.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { libraryMarkdown } from "./assets.mjs"
import { prettyJson } from "./json.mjs"
import { learnMarkdown } from "./learn.mjs"
import { contentFiles, defPages, describeDef, docsRoot, repoRoot, sceneSchema, urlOf } from "./schema.mjs"
// The chart and pipeline components read the same file.
import benchData from "../data/benchmarks.json" with { type: "json" }

export function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/)
  const data = {}
  if (m) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^(\w+):\s*(.*)$/)
      if (kv) data[kv[1]] = kv[2].replace(/^["']|["']$/g, "")
    }
  }
  return { data, body: m ? text.slice(m[0].length) : text }
}

// Text for a GFM table cell: newlines become spaces and pipes are escaped. Backslashes right
// before a pipe are doubled so they can't cancel its escape (`a\|b` -> `a\\\|b`); other
// backslashes stay as they are, since GFM keeps them literal in code spans, where most of
// these values sit. One pass, no regex over the backslash runs.
function cell(s = "") {
  let out = ""
  let run = 0
  for (const c of String(s).replace(/\n(?!\n)/g, " ")) {
    if (c === "|") out += "\\".repeat(run) + "\\|"
    else out += c
    run = c === "\\" ? run + 1 : 0
  }
  return out
}

/** Text with its HTML tags removed, repeated until none are left (so `<scr<b>ipt>` can't reassemble). */
function stripTags(s) {
  let prev
  do {
    prev = s
    s = s.replace(/<[^>]+>/g, "")
  } while (s !== prev)
  return s
}

function fieldsTable(fields) {
  const rows = fields.map(
    (f) =>
      `| \`${f.name}\`${f.required ? " (required)" : ""} | \`${cell(f.type)}\` | ${f.default !== undefined ? `\`${cell(f.default)}\`` : "-"} | ${cell(f.description)} |`
  )
  return ["| Property | Type | Default | Description |", "| --- | --- | --- | --- |", ...rows].join("\n")
}

/** A schema `$def` as Markdown. */
export function schemaMarkdown(def, title) {
  const d = describeDef(def)
  const out = [`### ${title ?? def}`]
  if (d.description) out.push(cell(d.description))
  if (d.type) out.push(`Type: \`${d.type}\``)
  if (d.fields.length) out.push(fieldsTable(d.fields))
  if (d.values.length) {
    out.push(
      ["| Value | Description |", "| --- | --- |", ...d.values.map((v) => `| \`${JSON.stringify(v.value)}\` | ${cell(v.description)} |`)].join("\n")
    )
  }
  for (const v of d.variants) {
    out.push(`- \`{"${v.name}": ${v.type ?? "{ … }"}}\`${v.description ? `: ${cell(v.description)}` : ""}`)
    if (v.fields.length) out.push(fieldsTable(v.fields))
  }
  return out.join("\n\n")
}

function renderPath(name) {
  for (const ext of ["gif", "png", "jpg"]) {
    if (existsSync(path.join(docsRoot, "public/renders", `${name}.${ext}`))) return `/renders/${name}.${ext}`
  }
}

function tsExampleMarkdown(file, caption) {
  const code = readFileSync(path.join(repoRoot, "examples/ts", file), "utf8").trim()
  return [`\`\`\`ts title="examples/ts/${file}"`, code, "```", caption ? `\n${caption}` : ""].join("\n").trim()
}

function exampleMarkdown(name, site) {
  const code = readFileSync(path.join(repoRoot, "examples/ts/docs", `${name}.ts`), "utf8").trim()
  const render = renderPath(name)
  return [
    `\`\`\`ts title="examples/ts/docs/${name}.ts"\n${code}\n\`\`\``,
    render ? `![Render of ${name}](${site}${render})` : "",
  ].filter(Boolean).join("\n\n")
}

function errorMarkdown(code) {
  const e = JSON.parse(readFileSync(path.join(docsRoot, "reference/errors.json"), "utf8"))[code]
  const src = e.patch ?? e.scene
  const pretty = prettyJson(src ?? "")
  return [
    `**${e.severity}.** ${e.description}${e.player_only ? " Only the lean player build reports this." : ""}`,
    src ? `\`\`\`json title="${e.patch ? "Patch" : `Scene (${e.mode} mode)`}"\n${pretty}\n\`\`\`` : "",
    `- Path: \`${e.path || '""'}\`\n- Message: ${e.message}\n- Fix: ${e.suggested_fix}`,
  ].filter(Boolean).join("\n\n")
}

function typeIndexMarkdown(site) {
  const pages = defPages()
  const rows = Object.keys(sceneSchema().$defs).sort().map((name) => {
    const d = (describeDef(name).description ?? "").split(/(?<=\.)\s/)[0]
    return `| [\`${name}\`](${site}${pages[name]}#${name.toLowerCase()}) | ${cell(d)} |`
  })
  return ["| Type | Description |", "| --- | --- |", ...rows].join("\n")
}

const attr = (tag, name) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1]

/** An MDX page's body as Markdown. Links stay absolute paths unless `site` is set. */
export function toMarkdown(body, { site = "" } = {}) {
  // Leave fenced code alone.
  return body
    .split(/^(```[\s\S]*?^```)$/m)
    .map((part, i) => {
      if (i % 2) return part
      return learnMarkdown(part, site)
        .replace(/<SchemaTable\s+([^>]*?)\/>/g, (_, a) => schemaMarkdown(attr(a, "def"), attr(a, "title")))
        .replace(/<TypeIndex\s*\/>/g, () => typeIndexMarkdown(site))
        .replace(/<AssetLibrary\s+([^>]*?)\/>/g, (_, a) => libraryMarkdown(attr(a, "category"), site))
        .replace(/<ErrorCode\s+([^>]*?)\/>/g, (_, a) => errorMarkdown(attr(a, "code")))
        .replace(/<Example\s+([^>]*?)\/>/g, (_, a) => exampleMarkdown(attr(a, "name"), site))
        .replace(/<TsExample\s+([^>]*?)\/>/g, (_, a) => tsExampleMarkdown(attr(a, "file"), attr(a, "caption")))
        .replace(/<LiveExample\s+([^>]*?)\/>/g, (_, a) => tsExampleMarkdown(`live/${attr(a, "id")}.ts`, attr(a, "caption") && `Live example: ${attr(a, "caption")}`))
        .replace(/<Pipeline\s*\/>/g, () => pipelineMarkdown())
        .replace(/<Architecture\s*\/>/g, () => architectureMarkdown())
        .replace(/<AuthoringChart[^>]*?\/>/g, () => authoringMarkdown())
        .replace(/<BenchChart\s+([\s\S]*?)\/>/g, (_, a) => benchMarkdown(attr(a, "metric"), attr(a, "backend")))
        .replace(/<BarChart[\s\S]*?\/>/g, () => bundleMarkdown())
        .replace(/<figure className="my-0">\s*<img src="([^"]+)" alt="([^"]*)"[^>]*\/>\s*<figcaption[^>]*>([\s\S]*?)<\/figcaption>\s*<\/figure>/g,
          (_, src, alt, cap) => `![${alt}](${src})\n\n${stripTags(cap).trim()}`)
        .replace(/(?:<div className="not-prose my-6 grid gap-6 sm:grid-cols-2">|<\/div>)\n?/g, "")
        .replace(/!\[([^\]]*)\]\((\/(?:renders|benchmarks)\/[^)]+)\)/g, (_, alt, src) => `![${alt}](${site}${src})`)
        .replace(/<Card\s+([\s\S]*?)\/>/g, (_, a) => {
          const d = attr(a, "description")
          return `- [${attr(a, "title")}](${site}${attr(a, "href")})${d ? `: ${d}` : ""}`
        })
        .replace(/<Callout(?:\s+type="(\w+)")?>\s*([\s\S]*?)\s*<\/Callout>/g, (_, t, inner) =>
          `> **${t === "todo" ? "Coming soon" : t === "warning" ? "Warning" : "Note"}:** ${inner.trim()}`
        )
        .replace(/<\/?(Cards|Steps)>\n?/g, "")
        .replace(/\]\((\/[^)]*)\)/g, (_, href) => `](${site}${href})`)
    })
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}


function pipelineMarkdown() {
  return [
    "```text",
    "agent -> typed TypeScript (@motion-sdk/scene) -> checks (tsc --strict, validate, verify) -> scene JSON",
    "                                                   ^  errors with a path and a suggested fix  |",
    "scene JSON -> wgpu renderer (Rust) -> browser player (WebGPU, WebGL2 fallback, wasm)",
    "                                   -> motion-sdk CLI: MP4, GIF, PNG",
    "```",
  ].join("\n")
}

function architectureMarkdown() {
  return [
    "```text",
    "agent -> typed TypeScript (@motion-sdk/scene) -> scene JSON or RFC 6902 patches",
    "                                                    |",
    "                                                    v",
    "                                              motion-sdk-spec -- validate --> issues with path + suggested_fix",
    "                                                    |                              |",
    "                                                    |                              +-- back to the agent",
    "                                                    v",
    "                                              motion-sdk-core (scene graph, timeline at any t, state machines)",
    "                                                    |",
    "                                                    v",
    "                                              motion-sdk-render (wgpu: WebGPU, WebGL2, Vulkan, Metal, DX12)",
    "                                                 /                    \\",
    "                                                v                      v",
    "                                     browser player              motion-sdk-export --> MP4, GIF, PNG",
    "                                     (@motion-sdk/core, wasm)    (motion-sdk CLI)",
    "```",
  ].join("\n")
}

const num = (v) => (v == null ? "not yet measured" : String(v))

function benchMarkdown(metric, backend) {
  const key = { frame: "frame_p50_ms", p95: "frame_p95_ms", js: "js_p50_ms", ttff: "ttff_ms", draws: "draw_calls" }[metric ?? "frame"]
  const groups = benchData.gpu.groups.filter((g) => g.backend === (backend ?? "webgpu"))
  return groups
    .map((g) => `- ${g.label}: ` + g.series.map((s) => `${s.name} ${num(s[key])}${metric === "draws" ? "" : " ms"}`).join("; "))
    .join("\n")
}

function bundleMarkdown() {
  return benchData.bundle.cases.map((c) => `- ${c.name}: ${c.brotli.toLocaleString("en-US")} B brotli`).join("\n")
}

function authoringMarkdown() {
  return benchData.authoring
    .filter((r) => r.split === "overall" && r.model !== "oracle")
    .map((r) => `- ${r.model}: renders ${r.renders}% (${r.n} prompts)`)
    .join("\n")
}

/** Every page: its URL, title, description, section and Markdown. */
export function allPages({ site = "" } = {}) {
  return contentFiles()
    .map((file) => {
      const { data, body } = frontmatter(readFileSync(file, "utf8"))
      const url = urlOf(file)
      const section = url.split("/")[2] ?? "concepts"
      return {
        file,
        url,
        section,
        title: data.title,
        description: data.description,
        markdown: `# ${data.title}\n\n${data.description ? `${data.description}\n\n` : ""}${toMarkdown(body, { site })}\n`,
      }
    })
}
