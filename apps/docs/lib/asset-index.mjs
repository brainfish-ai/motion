// The /assets search index, built from the library manifests
// (assets/library/<category>/<name>.asset.json). scripts/asset-index.mjs
// writes it to data/asset-index.json and `npm run check` fails when the
// committed copy no longer matches the manifests.

import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { categoryTitles, sourceText } from "./assets.mjs"
import { docsRoot, repoRoot } from "./schema.mjs"

export const libraryDir = path.join(repoRoot, "assets/library")
export const indexFile = path.join(docsRoot, "data/asset-index.json")

/** Every `*.asset.json` under the library, sorted by path. */
export function manifestFiles(dir = libraryDir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => readdirSync(path.join(dir, d.name)).filter((f) => f.endsWith(".asset.json")).map((f) => path.join(dir, d.name, f)))
    .sort()
}

const titleOf = (c) => categoryTitles[c] ?? c.charAt(0).toUpperCase() + c.slice(1)
const order = Object.keys(categoryTitles)
const rank = (c) => (order.includes(c) ? order.indexOf(c) : order.length)

/** One manifest as a search entry: only what the page shows or matches on. */
export function entryOf(m) {
  const b = m.build ?? {}
  const e = {
    id: m.id,
    name: m.name,
    category: m.category,
    kind: m.kind,
    description: m.description ?? "",
    tags: m.tags ?? [],
    licence: m.licence,
    author: m.author ?? "",
    source: sourceText(m),
    source_url: m.source_url ?? "",
    thumb: b.thumbnail ? `/library/${m.category}/${b.thumbnail.file}` : null,
    size: b.size ?? null,
    tile: m.source?.textures?.tile ?? null,
    bytes: b.bytes ?? null,
    sha256: b.sha256 ?? null,
  }
  if (m.attribution) e.attribution = m.attribution
  return e
}

/** The whole index, in catalogue order (category, then id). */
export function buildAssetIndex(dir = libraryDir) {
  const manifests = manifestFiles(dir).map((f) => {
    const m = JSON.parse(readFileSync(f, "utf8"))
    const rel = path.relative(dir, f).split(path.sep).join("/")
    if (rel !== `${m.id}.asset.json`) throw new Error(`${rel}: manifest id is ${m.id}`)
    return m
  })
  const assets = manifests.map(entryOf).sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category) || a.id.localeCompare(b.id))
  const counts = new Map()
  for (const a of assets) counts.set(a.category, (counts.get(a.category) ?? 0) + 1)
  return {
    generated_by: "npm run assets-index -w @motion-sdk/docs (from assets/library/**/*.asset.json)",
    count: assets.length,
    categories: [...counts].map(([id, count]) => ({ id, title: titleOf(id), count })),
    assets,
  }
}

export const serializeIndex = (index) => JSON.stringify(index, null, 1) + "\n"

/** The committed index matches the manifests; returns a reason when it doesn't. */
export function staleReason(dir = libraryDir, file = indexFile) {
  const want = serializeIndex(buildAssetIndex(dir))
  let have = ""
  try { have = readFileSync(file, "utf8") } catch { return `${path.relative(repoRoot, file)} is missing` }
  if (have === want) return null
  const ids = (s) => { try { return new Set(JSON.parse(s).assets.map((a) => a.id)) } catch { return new Set() } }
  const [h, w] = [ids(have), ids(want)]
  const added = [...w].filter((id) => !h.has(id))
  const removed = [...h].filter((id) => !w.has(id))
  const detail = [added.length && `missing ${added.join(", ")}`, removed.length && `no longer in the library: ${removed.join(", ")}`].filter(Boolean).join("; ")
  return `${path.relative(repoRoot, file)} is out of date with assets/library${detail ? ` (${detail})` : " (manifest fields changed)"}`
}
