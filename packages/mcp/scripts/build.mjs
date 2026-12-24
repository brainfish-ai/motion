// Build @motion-sdk/mcp from the repository:
//
//   dist/content.json       docs pages (Markdown), skills, typed examples (source +
//                           built JSON), the scene schema, the @motion-sdk/scene
//                           sources and TypeScript's lib declarations
//   dist/wasm/              the authoring wasm validator (packages/core/wasm/webgpu-authoring,
//                           from scripts/build-wasm.sh webgpu-authoring), when built
//   dist/cli.js             the local server (stdio, or --http), `npx @motion-sdk/mcp`
//   apps/docs/out/api/mcp.mjs  the remote server (GitHub sign-in) as one
//                           self-contained Vercel function deployed with the docs site
//                           (content and wasm inlined), when --remote is passed. Run it
//                           after the docs build, which recreates apps/docs/out.
//
//   node packages/mcp/scripts/build.mjs [--remote [--remote-out <file>]] [--content-only] [--jobs N]
//
// Examples build in child processes, `--jobs` at a time (default one per core);
// the content does not depend on it.

import { execFile, execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { jobsArg, mapLimit } from "../../../scripts/map-limit.mjs"

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const repo = path.resolve(pkgDir, "../..")
const dist = path.join(pkgDir, "dist")
const argv = process.argv.slice(2)
const args = new Set(argv)
const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"))
const site = "https://motionsdk.dev"
// Larger built scenes (glTF-heavy showcases) stay out of the bundle; the TS source is always there.
const MAX_EXAMPLE_JSON = 256 * 1024

mkdirSync(dist, { recursive: true })

const frontmatter = (text) => {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/)
  const data = {}
  if (m) for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*)$/)
    if (kv) data[kv[1]] = kv[2].replace(/^["']|["']$/g, "")
  }
  return { data, body: m ? text.slice(m[0].length) : text }
}

// Docs: the same Markdown the site serves as /docs/<page>.md.
const { allPages } = await import(pathToFileURL(path.join(repo, "apps/docs/lib/markdown.mjs")).href)
const docs = allPages({ site }).map((p) => ({
  path: p.url === "/docs" ? "index" : p.url.replace(/^\/docs\//, ""),
  url: p.url,
  section: p.url === "/docs" ? "start" : p.section,
  title: p.title ?? "",
  description: p.description ?? "",
  markdown: p.markdown,
})).sort((a, b) => a.path.localeCompare(b.path))

// Skills: skills/* and every plugin's skills/*.
const skillDirs = [path.join(repo, "skills")]
for (const p of readdirSync(path.join(repo, "packages"))) {
  const d = path.join(repo, "packages", p, "skills")
  if (p.startsWith("plugin-") && existsSync(d)) skillDirs.push(d)
}
const skills = []
for (const dir of skillDirs) {
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name, "SKILL.md")
    if (!existsSync(file)) continue
    const text = readFileSync(file, "utf8")
    const { data } = frontmatter(text)
    skills.push({ name: data.name ?? name, path: path.relative(repo, path.dirname(file)), description: data.description ?? "", markdown: text })
  }
}

// Examples: examples/ts/*.ts, built the way the docs build its live demos.
const { demos } = await import(pathToFileURL(path.join(repo, "apps/docs/lib/demos.mjs")).href)
const demoById = new Map(demos.map((d) => [d.id, d]))
const leadComment = (src) => {
  const m = src.match(/^\s*\/\*\*([\s\S]*?)\*\//)
  if (!m) return ""
  const text = m[1].split("\n").map((l) => l.replace(/^\s*\* ?/, "")).join("\n").trim()
  return text.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim()
}
const titleOf = (id) => id.split("-").map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ")
const exDir = path.join(repo, "examples/ts")
const buildExample = (file) => new Promise((resolve) => {
  execFile(process.execPath, ["--no-warnings", "--input-type=module", "-e",
    `const m = await import(${JSON.stringify(pathToFileURL(path.join(exDir, file)).href)}); const s = m.default ?? m.scene; if (!s || typeof s !== "object") process.exit(3); process.stdout.write(JSON.stringify(s))`],
    { cwd: repo, maxBuffer: 512 << 20, timeout: 120_000, encoding: "buffer" },
    (error, stdout, stderr) => resolve({ error, stdout, stderr }))
})
const files = readdirSync(exDir).filter((f) => f.endsWith(".ts")).sort()
const examples = await mapLimit(files, jobsArg(argv), async (file) => {
  const id = file.replace(/\.ts$/, "")
  const source = readFileSync(path.join(exDir, file), "utf8")
  const demo = demoById.get(id)
  let json = null
  let jsonBytes = 0
  const { error, stdout, stderr } = await buildExample(file)
  if (!error) {
    jsonBytes = stdout.length
    if (stdout.length <= MAX_EXAMPLE_JSON) json = stdout.toString("utf8")
  } else if (error.code !== 3) {
    // Exit 3: a helper module (characters, casts) other examples import, with no scene export.
    console.warn(`examples/ts/${file}: not built (${String(stderr || error.message).trim().split("\n").pop()})`)
  }
  return {
    id,
    title: demo?.title ?? titleOf(id),
    category: demo?.category ?? "Example",
    description: demo?.description ?? leadComment(source),
    source,
    json,
    jsonBytes,
  }
})

// The scene schema.
const schema = JSON.parse(readFileSync(path.join(repo, "schema/scene.schema.json"), "utf8"))

// @motion-sdk/scene (and the img2scene plugin's browser-safe helpers) as virtual
// files, with import specifiers from each package's `exports`.
const vendor = {}
const modules = {}
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const f = path.join(dir, n)
  return statSync(f).isDirectory() ? walk(f) : [f]
})
for (const [name, dir, keep] of [
  ["@motion-sdk/scene", "packages/scene", (sub) => sub !== "./verify"],
  ["@motion-sdk/plugin-img2scene", "packages/plugin-img2scene", (sub) => sub === "."],
]) {
  const root = path.join(repo, dir)
  const exp = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).exports
  for (const f of walk(path.join(root, "src")).filter((f) => f.endsWith(".ts"))) {
    vendor[`/vendor/${path.relative(path.join(repo, "packages"), f)}`] = readFileSync(f, "utf8")
  }
  for (const [sub, target] of Object.entries(exp)) {
    if (typeof target !== "string" || !target.endsWith(".ts") || !keep(sub)) continue
    modules[sub === "." ? name : `${name}/${sub.slice(2)}`] = `/vendor/${path.relative(path.join(repo, "packages"), path.join(root, target))}`
  }
}

// TypeScript's lib for ES2022 (every file it references), read from the compiler the
// typechecker embeds so declarations and checker always match.
const { default: ts6 } = await import(import.meta.resolve("@typescript/typescript6", pathToFileURL(path.join(pkgDir, "package.json")).href))
const tsLibDir = path.dirname(ts6.getDefaultLibFilePath({}))
const tsLib = {}
const addLib = (file) => {
  if (tsLib[file]) return
  const text = readFileSync(path.join(tsLibDir, file), "utf8")
  tsLib[file] = text
  for (const m of text.matchAll(/\/\/\/\s*<reference\s+lib="([^"]+)"/g)) addLib(`lib.${m[1].toLowerCase()}.d.ts`)
}
addLib("lib.es2022.d.ts")

let commit = null
try {
  commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repo, stdio: ["ignore", "pipe", "ignore"] }).toString().trim()
} catch {}

const content = { version: pkg.version, commit, site, docs, skills, examples, schema, vendor, modules, tsLib }
writeFileSync(path.join(dist, "content.json"), JSON.stringify(content))
const kb = (n) => `${Math.round(n / 1024)} kB`
console.log(`content: ${docs.length} docs pages, ${skills.length} skills, ${examples.length} examples (${examples.filter((e) => e.json).length} with JSON), ${Object.keys(vendor).length} scene sources, ${Object.keys(tsLib).length} lib files, ${kb(statSync(path.join(dist, "content.json")).size)}`)

// The authoring wasm validator.
const wasmSrc = path.join(repo, "packages/core/wasm/webgpu-authoring")
const wasmOut = path.join(dist, "wasm")
rmSync(wasmOut, { recursive: true, force: true })
if (existsSync(path.join(wasmSrc, "motion_sdk_bg.wasm"))) {
  mkdirSync(wasmOut, { recursive: true })
  for (const f of ["motion_sdk.js", "motion_sdk_bg.wasm"]) cpSync(path.join(wasmSrc, f), path.join(wasmOut, f))
  console.log(`wasm: validator copied (${kb(statSync(path.join(wasmOut, "motion_sdk_bg.wasm")).size)})`)
} else {
  console.warn("wasm: packages/core/wasm/webgpu-authoring is missing (run scripts/build-wasm.sh webgpu-authoring); validate_scene falls back to the motion-sdk CLI")
}

if (args.has("--content-only")) process.exit(0)

const esbuild = await import("esbuild")
const external = ["@modelcontextprotocol/sdk", "zod", "@typescript/typescript6", "esbuild", "express", "express-rate-limit", "cors"]
await esbuild.build({
  entryPoints: [path.join(pkgDir, "src/cli.ts")],
  outfile: path.join(dist, "cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: [...external.map((e) => `${e}`), ...external.map((e) => `${e}/*`), "./wasm/*"],
  banner: { js: "#!/usr/bin/env node" },
  legalComments: "none",
  logLevel: "warning",
})
console.log(`cli: dist/cli.js (${kb(statSync(path.join(dist, "cli.js")).size)})`)

if (args.has("--remote")) {
  const i = argv.indexOf("--remote-out")
  const out = path.resolve(i >= 0 ? argv[i + 1] : path.join(repo, "apps/docs/out/api/mcp.mjs"))
  await esbuild.build({
    entryPoints: [path.join(pkgDir, "src/vercel.ts")],
    outfile: out,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    loader: { ".wasm": "binary" },
    // The TypeScript 6 compiler is CommonJS: it requires Node builtins and reads __filename.
    banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __fu(new URL('.', import.meta.url));" },
    legalComments: "none",
    logLevel: "warning",
  })
  console.log(`remote: ${path.relative(repo, out)} (${kb(statSync(out).size)})`)
}
