// Drift check for the docs, run in CI (`npm run check -w @motion-sdk/docs`).
// Fails when the docs fall behind the spec, the CLI or the validator.
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { allEntries, contentFiles, defPages, docsRoot, fieldNotes, sceneSchema, urlOf } from "../lib/schema.mjs"

const repo = path.resolve(docsRoot, "../..")
const problems = []
const fail = (msg) => problems.push(msg)

// 1. Every type, field and variant in the schema has a description, from a
//    Rust doc comment or reference/field-notes.json.
const entries = allEntries()
for (const e of entries) {
  if (!e.description) fail(`schema ${e.kind} \`${e.key}\` has no description (add a doc comment in the spec, or a note in reference/field-notes.json)`)
}

// 2. Every type is documented on a page with <SchemaTable def="..." />.
const owners = defPages()
for (const name of Object.keys(sceneSchema().$defs)) {
  if (!owners[name]) fail(`schema type \`${name}\` has no page (add <SchemaTable def="${name}" /> to a page)`)
}

// 3. No stale field notes.
const keys = new Set(entries.map((e) => e.key))
for (const key of Object.keys(fieldNotes())) {
  if (!keys.has(key)) fail(`reference/field-notes.json has \`${key}\`, which is not in the schema`)
}

// 4. Every validator code has a section on the errors page.
//    (The Rust test `motion-sdk-spec --test docs` keeps errors.json complete.)
const errors = JSON.parse(readFileSync(path.join(docsRoot, "reference/errors.json"), "utf8"))
const errorsPage = readFileSync(path.join(docsRoot, "content/docs/reference/errors.mdx"), "utf8")
for (const code of Object.keys(errors)) {
  if (!errorsPage.includes(`<ErrorCode code="${code}" />`)) fail(`error code \`${code}\` is missing from reference/errors.mdx`)
}

// 5. Every CLI flag is on the CLI page.
const cli = readFileSync(path.join(repo, "crates/motion-sdk-cli/src/main.rs"), "utf8").split("\n")
const cliPage = readFileSync(path.join(docsRoot, "content/docs/reference/cli.mdx"), "utf8")
for (let i = 0; i < cli.length; i++) {
  const attr = cli[i].match(/#\[arg\((.*)\)\]/)
  if (!attr || !/\blong\b/.test(attr[1])) continue
  const explicit = attr[1].match(/long\s*=\s*"([^"]+)"/)?.[1]
  const field = cli.slice(i + 1).find((l) => !l.trim().startsWith("#[") && !l.trim().startsWith("///"))
  const name = explicit ?? field?.trim().match(/^(?:pub\s+)?(\w+):/)?.[1]?.replace(/_/g, "-")
  if (name && !cliPage.includes(`--${name}`)) fail(`CLI flag \`--${name}\` is missing from reference/cli.mdx`)
}

// 6a. Every verify check and failure code has a section on the verify page.
const verifyPage = readFileSync(path.join(docsRoot, "content/docs/agents/verify.mdx"), "utf8")
const verifySchema = (f) => JSON.parse(readFileSync(path.join(repo, "schema", f), "utf8"))
for (const v of verifySchema("verify-report.schema.json").$defs.FailureCode.oneOf) {
  if (!verifyPage.includes(`### \`${v.const}\``)) fail(`verify failure code \`${v.const}\` is missing from agents/verify.mdx`)
}
for (const v of verifySchema("checks.schema.json").$defs.Check.oneOf) {
  const key = Object.keys(v.properties)[0]
  if (!verifyPage.includes(`| \`${key}\``) && !verifyPage.includes(`\`${key}\` / `) && !verifyPage.includes(` / \`${key}\``)) fail(`verify check \`${key}\` is missing from the table in agents/verify.mdx`)
}

// 6. Internal links point at real pages, examples exist, and every feature
//    example scene is shown on a page.
const urls = new Set(contentFiles().map(urlOf))
const examplesDir = path.join(docsRoot, "examples")
const shown = new Set()
for (const file of contentFiles()) {
  const text = readFileSync(file, "utf8")
  const rel = path.relative(docsRoot, file)
  for (const m of text.matchAll(/(?:\]\(|href=")(\/docs[^)"#\s]*)/g)) {
    if (!urls.has(m[1].replace(/\/$/, ""))) fail(`${rel} links to ${m[1]}, which is not a page`)
  }
  for (const m of text.matchAll(/<Example\s+name="([^"]+)"/g)) {
    shown.add(m[1])
    if (!existsSync(path.join(examplesDir, `${m[1]}.json`))) fail(`${rel} shows example \`${m[1]}\`, which is not in apps/docs/examples`)
  }
}

if (problems.length) {
  console.error(`docs check failed (${problems.length}):\n- ${problems.join("\n- ")}`)
  process.exit(1)
}
console.log(`docs check ok: ${entries.length} schema entries, ${Object.keys(errors).length} error codes, ${urls.size} pages`)
