// Search, URL state and snippets for the /assets browser. Browser-safe (no
// Node imports) so the page's client component and node --test share it.

/**
 * @typedef {{ id: string, name: string, category: string, kind: string, description: string, tags: string[],
 *   licence: string, author: string, source: string, source_url: string, thumb: string | null,
 *   size: number[] | null, tile: number[] | null, bytes: number | null, sha256: string | null, attribution?: string }} AssetEntry
 */

const fold = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
// " word word " so a word-start test is a plain substring test for " term".
const words = (s) => ` ${fold(s).replace(/[^a-z0-9]+/g, " ").trim()} `

/** Query text as lowercase terms; every term has to match an entry. */
export const terms = (q) => fold(q).split(/[\s,]+/).filter(Boolean)

/**
 * Lowercased fields for each entry, built once per page load.
 * @param {AssetEntry[]} assets
 * @param {Record<string, string>} [titles] category id -> display title
 */
export function prepareIndex(assets, titles = {}) {
  return assets.map((a, order) => {
    const base = a.id.slice(a.id.indexOf("/") + 1)
    return {
      a, order,
      id: fold(a.id), base: fold(base), idWords: words(a.id),
      name: fold(a.name), nameWords: words(a.name),
      tags: a.tags.map(fold), tagWords: words(a.tags.join(" ")),
      cat: words(`${a.category} ${titles[a.category] ?? ""} ${a.kind}`),
      desc: fold(a.description), descWords: words(a.description),
    }
  })
}

/** How well one term matches one entry; 0 means it doesn't. */
export function termScore(p, t) {
  const w = ` ${t}`
  let s = 0
  if (p.id === t || p.base === t) s += 60
  else if (p.idWords.includes(w)) s += 30
  else if (p.id.includes(t)) s += 20
  if (p.nameWords.includes(w)) s += 20
  else if (p.name.includes(t)) s += 12
  if (p.tags.includes(t)) s += 18
  else if (p.tagWords.includes(w)) s += 12
  else if (p.tags.some((g) => g.includes(t))) s += 8
  if (p.cat.includes(`${w} `)) s += 15
  else if (p.cat.includes(w)) s += 10
  if (p.descWords.includes(w)) s += 6
  else if (p.desc.includes(t)) s += 3
  return s
}

/**
 * Entries matching the query and category, best first (catalogue order on ties).
 * @param {ReturnType<typeof prepareIndex>} prepared
 * @returns {AssetEntry[]}
 */
export function searchAssets(prepared, q = "", category = "") {
  const ts = terms(q)
  const out = []
  for (const p of prepared) {
    if (category && p.a.category !== category) continue
    let score = 0
    for (const t of ts) {
      const s = termScore(p, t)
      if (!s) { score = -1; break }
      score += s
    }
    if (score >= 0) out.push([score, p])
  }
  return out.sort((x, y) => y[0] - x[0] || x[1].order - y[1].order).map(([, p]) => p.a)
}

/** `?q=&category=&asset=` as state; unknown categories are dropped. */
export function readQuery(search, categories = []) {
  const params = new URLSearchParams(search)
  const category = params.get("category") ?? ""
  return {
    q: params.get("q") ?? "",
    category: categories.length && !categories.includes(category) ? "" : category,
    asset: params.get("asset") ?? "",
  }
}

/** State as a query string ("" when everything is the default). */
export function writeQuery({ q = "", category = "", asset = "" }) {
  const params = new URLSearchParams()
  if (q.trim()) params.set("q", q.trim())
  if (category) params.set("category", category)
  if (asset) params.set("asset", asset)
  const s = params.toString()
  return s ? `?${s}` : ""
}

/** How a scene references the entry, as JSON and as @motion-sdk/scene TypeScript. */
export function snippets(a) {
  const id = JSON.stringify(a.id)
  if (a.kind === "material") {
    return {
      inline: `"material": ${id}`,
      json: `{\n  "nodes": {\n    "wall": {\n      "mesh": {"geometry": {"box": {"size": [4, 3, 0.3]}}, "material": ${id}}\n    }\n  }\n}`,
      ts: `import { mesh, node } from "@motion-sdk/scene"\n\nconst wall = node({\n  mesh: mesh({ box: { size: [4, 3, 0.3] } }, { material: ${id} }),\n})`,
    }
  }
  const base = a.id.slice(a.id.indexOf("/") + 1)
  const key = base.replace(/-/g, "_")
  const name = base.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())
  const placed = a.size ? `, "transform": {"position": [0, 0, 0]}` : ""
  return {
    inline: `"asset": ${id}`,
    json: `{\n  "nodes": {\n    "${key}": {"asset": ${id}${placed}}\n  }\n}`,
    ts: `import { node } from "@motion-sdk/scene"\n\nconst ${/^\d/.test(name) ? `_${name}` : name} = node({ asset: ${id}${a.size ? ", transform: { position: [0, 0, 0] }" : ""} })`,
  }
}

const fixed = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, "").replace(/\.$/, ""))

/** Real-world size: a model's width x height x depth, or one repeat of a material. */
export function sizeLabel(a) {
  if (a.tile) return `${a.tile.map(fixed).join(" × ")} m per repeat`
  if (a.size) return `${a.size.map(fixed).join(" × ")} m (w × h × d)`
  return ""
}

export function bytesLabel(n) {
  if (n == null) return ""
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
