// The scene JSON Schema, read the way the docs show it. The schema is
// generated from the Rust spec types (`schema/scene.schema.json`, kept fresh by
// a test in motion-sdk-spec), so the reference tables built from it can't
// drift from the engine. Plain JS: the Next app and the Node scripts in
// scripts/ share it.

import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
export const docsRoot = path.resolve(here, "..")
export const repoRoot = path.resolve(docsRoot, "../..")
export const contentDir = path.join(docsRoot, "content/docs")

let cached
/** The scene schema, with `Scene` added to `$defs` for the root object. */
export function sceneSchema() {
  if (!cached) {
    const raw = JSON.parse(
      readFileSync(path.join(repoRoot, "schema/scene.schema.json"), "utf8")
    )
    const { $defs, ...root } = raw
    cached = { ...raw, $defs: { Scene: { ...root }, ...$defs } }
  }
  return cached
}

let notesCache
/**
 * Descriptions the docs add for fields whose Rust type has no doc comment
 * yet, keyed like `Geometry.box.size`. A doc comment in the spec always wins;
 * scripts/check-reference.mjs fails on notes for fields that no longer exist.
 */
export function fieldNotes() {
  if (!notesCache) {
    notesCache = JSON.parse(
      readFileSync(path.join(docsRoot, "reference/field-notes.json"), "utf8")
    )
  }
  return notesCache
}

const refName = (ref) => ref.replace("#/$defs/", "")

const trimNumber = (n) =>
  Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(6)))

/** A value as short JSON, with f32 noise like 0.3499999940395355 rounded. */
export function formatValue(value) {
  return JSON.stringify(value, (_, v) =>
    typeof v === "number" ? Number(trimNumber(v)) : v
  )
}

/** A schema's type as a short string, like `number (0 to 1)`, `[x, y, z]`, `Color`. */
export function typeOf(schema) {
  if (!schema || schema === true) return "any"
  if (schema.$ref) return refName(schema.$ref)
  if (schema.anyOf || schema.oneOf) {
    const alts = (schema.anyOf ?? schema.oneOf).filter((s) => s.type !== "null")
    const parts = alts.map(typeOf)
    return [...new Set(parts)].join(" | ")
  }
  if (schema.const !== undefined) return JSON.stringify(schema.const)
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(" | ")
  const t = Array.isArray(schema.type)
    ? schema.type.filter((x) => x !== "null")[0]
    : schema.type
  if (t === "array") {
    const item = schema.items ?? schema.prefixItems?.[0]
    if (
      schema.minItems !== undefined &&
      schema.minItems === schema.maxItems &&
      schema.minItems <= 4 &&
      item?.type === "number"
    ) {
      return `[${["x", "y", "z", "w"].slice(0, schema.minItems).join(", ")}]`
    }
    return `${typeOf(item)}[]`
  }
  if (t === "object") {
    if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
      return `map of ${typeOf(schema.additionalProperties)}`
    }
    return "object"
  }
  let out = t === "integer" ? "integer" : t ?? "any"
  const lo = schema.minimum ?? schema.exclusiveMinimum
  const hi = schema.maximum ?? schema.exclusiveMaximum
  if (lo !== undefined && hi !== undefined) out += ` (${trimNumber(lo)} to ${trimNumber(hi)})`
  else if (lo !== undefined && !(t === "integer" && lo === 0)) out += ` (≥ ${trimNumber(lo)})`
  else if (hi !== undefined) out += ` (≤ ${trimNumber(hi)})`
  return out
}

/** The `$defs` a schema refers to directly. */
export function refsOf(schema, out = new Set()) {
  if (!schema || typeof schema !== "object") return out
  if (schema.$ref) out.add(refName(schema.$ref))
  for (const v of Object.values(schema)) {
    if (Array.isArray(v)) v.forEach((x) => refsOf(x, out))
    else if (v && typeof v === "object") refsOf(v, out)
  }
  return out
}

/**
 * A `$def` as tables the docs render:
 * - `fields`: an object's properties,
 * - `values`: string values of an enum,
 * - `variants`: single-key objects like `{"sphere": {...}}`, each with its own fields.
 */
export function describeDef(name) {
  const def = sceneSchema().$defs[name]
  if (!def) throw new Error(`no $defs/${name} in scene.schema.json`)
  return describe(name, def)
}

function fieldsOf(key, schema) {
  const required = new Set(schema.required ?? [])
  return Object.entries(schema.properties ?? {}).map(([prop, s]) => ({
    key: `${key}.${prop}`,
    name: prop,
    type: typeOf(s),
    required: required.has(prop),
    default: s.default !== undefined ? formatValue(s.default) : undefined,
    description: s.description ?? fieldNotes()[`${key}.${prop}`],
  }))
}

function describe(name, def) {
  const out = {
    name,
    description: def.description,
    fields: [],
    values: [],
    variants: [],
    type: undefined,
  }
  const alts = def.oneOf ?? def.anyOf
  if (def.properties) out.fields = fieldsOf(name, def)
  if (def.enum) out.values = def.enum.map((v) => ({ value: v }))
  if (alts) {
    for (const alt of alts) {
      if (alt.const !== undefined) {
        out.values.push({ value: alt.const, description: alt.description })
      } else if (alt.enum) {
        for (const v of alt.enum) out.values.push({ value: v, description: alt.description })
      } else if (alt.type === "object" && alt.properties && Object.keys(alt.properties).length === 1 && alt.required?.length === 1) {
        const [variant, body] = Object.entries(alt.properties)[0]
        const inline = body.type === "object" && body.properties
        out.variants.push({
          name: variant,
          description: alt.description ?? body.description ?? fieldNotes()[`${name}.${variant}`],
          type: inline ? undefined : typeOf(body),
          fields: inline ? fieldsOf(`${name}.${variant}`, body) : [],
        })
      } else if (alt.type === "object" && alt.properties) {
        out.fields.push(...fieldsOf(name, alt))
      } else {
        out.type = out.type ? `${out.type} | ${typeOf(alt)}` : typeOf(alt)
      }
    }
  }
  if (!def.properties && !alts && !def.enum) out.type = typeOf(def)
  return out
}

/** Every documentable field and variant in the schema, for the drift check. */
export function allEntries() {
  const entries = []
  for (const name of Object.keys(sceneSchema().$defs)) {
    const d = describeDef(name)
    entries.push({ key: name, kind: "def", description: d.description ?? fieldNotes()[name] })
    for (const f of d.fields) entries.push({ key: f.key, kind: "field", description: f.description })
    for (const v of d.variants) {
      entries.push({ key: `${name}.${v.name}`, kind: "variant", description: v.description })
      for (const f of v.fields) entries.push({ key: f.key, kind: "field", description: f.description })
    }
  }
  return entries
}

/** Every `.mdx` file under content/docs, with its URL. */
export function contentFiles(dir = contentDir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name)
    if (statSync(file).isDirectory()) out.push(...contentFiles(file))
    else if (name.endsWith(".mdx")) out.push(file)
  }
  return out
}

/** `content/docs/features/water.mdx` → `/docs/features/water`. */
export function urlOf(file) {
  const rel = path.relative(contentDir, file).replace(/\.mdx$/, "")
  const parts = rel.split(path.sep).filter((p) => p !== "index")
  return "/" + ["docs", ...parts].join("/")
}

let ownerCache
/** Which page documents each `$def`: the first page with `<SchemaTable def="X" />`. */
export function defPages() {
  if (!ownerCache) {
    ownerCache = {}
    for (const file of contentFiles().sort()) {
      const text = readFileSync(file, "utf8")
      for (const m of text.matchAll(/<SchemaTable\s+def="([A-Za-z]+)"/g)) {
        ownerCache[m[1]] ??= urlOf(file)
      }
    }
  }
  return ownerCache
}
