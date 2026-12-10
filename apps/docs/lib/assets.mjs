// The asset library catalogue (assets/library/index.json, written by
// `motion-sdk assets build`), shared by the <AssetLibrary /> grid and the
// Markdown pages agents read. Thumbnails are copied to /library/ by
// scripts/prepare.mjs.

import { readFileSync } from "node:fs"
import path from "node:path"
import { repoRoot } from "./schema.mjs"

let cached
export function libraryIndex() {
  cached ??= JSON.parse(readFileSync(path.join(repoRoot, "assets/library/index.json"), "utf8"))
  return cached
}

export const categoryTitles = {
  street: "Street",
  buildings: "Buildings",
  nature: "Nature",
  interior: "Interior",
  characters: "Characters",
  skies: "Skies",
  fx: "Effects",
}

/** Assets grouped by category, in catalogue order. */
export function byCategory() {
  const groups = new Map(Object.keys(categoryTitles).map((c) => [c, []]))
  for (const a of libraryIndex().assets) groups.get(a.category)?.push(a)
  return [...groups].filter(([, list]) => list.length)
}

export const sizeText = (a) => {
  const s = a.build?.size
  return s ? s.map((v) => v.toFixed(2)).join(" x ") + " m" : ""
}

export const sourceText = (a) =>
  "procedural" in a.source ? "procedural" : a.source.download ? new URL(a.source.download.url).hostname : ""

export const thumbUrl = (a) =>
  a.build?.thumbnail ? `/library/${a.category}/${a.build.thumbnail.file}` : undefined

const cell = (s = "") => String(s).replace(/[\\|]/g, "\\$&").replace(/\n/g, " ")

/** One category as a Markdown table (ids link to thumbnails). */
export function libraryMarkdown(category, site = "") {
  const list = libraryIndex().assets.filter((a) => a.category === category)
  return [
    "| Id | Size (w x h x d) | Source | Licence | Description |",
    "| --- | --- | --- | --- | --- |",
    ...list.map((a) => {
      const img = thumbUrl(a)
      const id = img ? `[\`${a.id}\`](${site}${img})` : `\`${a.id}\``
      return `| ${id} | ${sizeText(a)} | ${sourceText(a)} | ${a.licence} | ${cell(a.description)} |`
    }),
  ].join("\n")
}
