"use client"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { bytesLabel, prepareIndex, readQuery, searchAssets, sizeLabel, snippets, writeQuery } from "@/lib/asset-search.mjs"
import { track } from "@/lib/analytics"
import { CopyButton } from "./copy-button"

export type AssetEntry = {
  id: string
  name: string
  category: string
  kind: string
  description: string
  tags: string[]
  licence: string
  author: string
  source: string
  source_url: string
  thumb: string | null
  size: number[] | null
  tile: number[] | null
  bytes: number | null
  sha256: string | null
  attribution?: string
}
export type AssetCategory = { id: string; title: string; count: number }

const site = "https://motionsdk.dev"
const docs = "/docs/features/assets"

function AssetDetails({ asset, title, onClose }: { asset: AssetEntry; title: string; onClose: () => void }) {
  const code = snippets(asset)
  const size = sizeLabel(asset)
  const rows: [string, ReactNode][] = [
    ["Category", title],
    ["Kind", asset.kind],
    ["Licence", asset.attribution ? `${asset.licence} (${asset.attribution})` : asset.licence],
    ["Author", asset.author],
    ["Source", asset.source_url ? <a href={asset.source_url} rel="noopener">{asset.source || "source"} ↗</a> : asset.source],
    ...(size ? [["Size", size] as [string, string]] : []),
    ...(asset.bytes != null ? [["File size", `${bytesLabel(asset.bytes)} (${asset.bytes.toLocaleString("en-US")} bytes)`] as [string, string]] : []),
  ]
  return <div className="asset-detail">
    <div className="dialog-heading">
      <h2 id="asset-dialog-title">{asset.name}</h2>
      <button type="button" className="button" onClick={onClose}>Close<span className="sr-only"> details</span></button>
    </div>
    <div className="asset-detail-top">
      {asset.thumb && <img src={asset.thumb} alt={`Thumbnail render of ${asset.name}`} width={256} height={256} className="asset-detail-thumb" />}
      <div className="asset-detail-facts">
        <p className="asset-detail-desc">{asset.description}</p>
        <div className="asset-id-row">
          <code className="asset-detail-id">{asset.id}</code>
          <CopyButton text={asset.id} label="Copy id" event="asset_id_copied" props={{ asset: asset.id }} />
        </div>
        {asset.tags.length > 0 && <ul className="asset-tags" aria-label="Tags">{asset.tags.map((t) => <li key={t}>{t}</li>)}</ul>}
      </div>
    </div>
    <dl className="asset-meta">
      {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      {asset.sha256 && <div><dt>sha256</dt><dd><code className="asset-hash">{asset.sha256}</code></dd></div>}
    </dl>
    <section className="asset-usage" aria-labelledby="asset-usage-title">
      <h3 id="asset-usage-title">Use it in a scene</h3>
      <div className="asset-id-row">
        <code>{code.inline}</code>
        <CopyButton text={code.inline} label="Copy" event="asset_snippet_copied" props={{ asset: asset.id, format: "inline" }} />
      </div>
      <div className="asset-code">
        <div className="asset-code-bar"><span>JSON</span><CopyButton text={code.json} label="Copy JSON" event="asset_snippet_copied" props={{ asset: asset.id, format: "json" }} /></div>
        <pre tabIndex={0}><code>{code.json}</code></pre>
      </div>
      <div className="asset-code">
        <div className="asset-code-bar"><span>TypeScript</span><CopyButton text={code.ts} label="Copy TS" event="asset_snippet_copied" props={{ asset: asset.id, format: "ts" }} /></div>
        <pre tabIndex={0}><code>{code.ts}</code></pre>
      </div>
      <p className="asset-resolve-note">
        The CLI resolves library ids when it renders, validates or verifies. For a browser player, run <code>motion-sdk assets resolve scene.json -o resolved.json</code> first and ship the result (<a href={`${docs}#how-assets-resolve`}>how assets resolve</a>).
      </p>
      <p className="asset-detail-links">
        <a href={asset.kind === "material" ? `${docs}#library-materials` : `${docs}#placing-an-asset`}>How {asset.kind === "material" ? "library materials" : "assets"} work</a>
        <CopyButton text={`${site}/assets?asset=${encodeURIComponent(asset.id)}`} label="Copy link" event="asset_link_copied" props={{ asset: asset.id }} />
      </p>
    </section>
  </div>
}

/** Search, filter and inspect every asset in the library (data/asset-index.json). */
export function AssetBrowser({ assets, categories }: { assets: AssetEntry[]; categories: AssetCategory[] }) {
  const titles = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c.title])), [categories])
  const prepared = useMemo(() => prepareIndex(assets, titles), [assets, titles])
  const [q, setQ] = useState("")
  const [category, setCategory] = useState("")
  const [openId, setOpenId] = useState("")
  const [synced, setSynced] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const chipRow = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLUListElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)

  const matching: AssetEntry[] = useMemo(() => searchAssets(prepared, q, ""), [prepared, q])
  const results = useMemo(() => (category ? matching.filter((a) => a.category === category) : matching), [matching, category])
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of matching) m.set(a.category, (m.get(a.category) ?? 0) + 1)
    return m
  }, [matching])
  const open = openId ? assets.find((a) => a.id === openId) ?? null : null

  // The URL is the state: read it on load and on back/forward, write it back on every change.
  useEffect(() => {
    const read = () => {
      const s = readQuery(location.search, categories.map((c) => c.id))
      setQ(s.q)
      setCategory(s.category)
      setOpenId(assets.some((a) => a.id === s.asset) ? s.asset : "")
      setSynced(true)
    }
    read()
    addEventListener("popstate", read)
    return () => removeEventListener("popstate", read)
  }, [assets, categories])
  useEffect(() => {
    if (!synced) return
    const next = writeQuery({ q, category, asset: openId })
    if (next !== location.search) history.replaceState(null, "", `${location.pathname}${next}`)
  }, [synced, q, category, openId])

  useEffect(() => {
    const t = setTimeout(() => { if (q.trim()) track("asset_searched", { q: q.trim().slice(0, 64), category, results: results.length }) }, 1200)
    return () => clearTimeout(t)
  }, [q, category, results.length])

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  // On narrow screens the chip row scrolls sideways; keep the selected chip in view.
  useEffect(() => {
    const row = chipRow.current
    const chip = row?.querySelector<HTMLElement>("[aria-pressed=true]")
    if (!row || !chip) return
    const left = chip.offsetLeft - row.offsetLeft
    if (left < row.scrollLeft || left + chip.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollTo({ left: left - 24 })
  }, [category])

  // "/" jumps to the search box from anywhere on the page that isn't a text field.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement
      if (t.closest("input, textarea, select, [contenteditable=true], dialog[open]")) return
      e.preventDefault()
      input.current?.focus()
    }
    addEventListener("keydown", onKey)
    return () => removeEventListener("keydown", onKey)
  }, [])

  const cards = () => [...(grid.current?.querySelectorAll<HTMLButtonElement>("[data-card]") ?? [])]
  const openAsset = (a: AssetEntry) => {
    setOpenId(a.id)
    track("asset_opened", { asset: a.id, category: a.category, q: q.trim().slice(0, 64) })
  }

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault()
      cards()[0]?.focus()
    } else if (e.key === "Escape" && q) {
      e.preventDefault()
      setQ("")
    }
  }
  // Arrow keys move between cards row by row, like a grid; Up from the first row returns to the search box.
  const onGridKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const list = cards()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    const top = list[0].offsetTop
    const cols = Math.max(1, list.findIndex((c) => c.offsetTop !== top) === -1 ? list.length : list.findIndex((c) => c.offsetTop !== top))
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }
    let j: number
    if (e.key in step) j = i + step[e.key]
    else if (e.key === "Home") j = 0
    else if (e.key === "End") j = list.length - 1
    else return
    e.preventDefault()
    if (j < 0 && e.key === "ArrowUp") return input.current?.focus()
    list[Math.min(list.length - 1, Math.max(0, j))]?.focus()
  }

  const chips = [{ id: "", title: "All", count: matching.length }, ...categories.map((c) => ({ ...c, count: counts.get(c.id) ?? 0 }))]
  const scope = category ? ` in ${titles[category]}` : ""
  return <>
    <div className="assets-toolbar">
      <form role="search" className="assets-search" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="asset-q">Search the asset library</label>
        <div className="assets-input">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="m11 11 3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          <input
            ref={input}
            id="asset-q"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="brick, lamp, oak, hdri…"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="asset-q-hint"
            aria-controls="asset-results"
          />
          <kbd aria-hidden="true">/</kbd>
        </div>
        <p id="asset-q-hint" className="sr-only">Matches ids, names, categories, tags and descriptions. Press Down to move to the results; use the arrow keys to move between them and Enter to open one.</p>
      </form>
      <div ref={chipRow} className="assets-chips" role="group" aria-label="Filter by category">
        {chips.map((c) => <button key={c.id || "all"} type="button" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
          {c.title}<span className="assets-chip-count">{c.count}</span>
        </button>)}
      </div>
    </div>
    <p className="assets-status" role="status" aria-live="polite">
      {results.length === assets.length ? `${assets.length} assets` : `${results.length} of ${assets.length} assets${q.trim() ? ` match “${q.trim()}”` : ""}${scope}`}
    </p>
    {results.length === 0 ? <div className="assets-empty">
      <p>No assets match{q.trim() ? ` “${q.trim()}”` : ""}{scope}.</p>
      <div className="assets-empty-actions">
        {q && <button type="button" className="button" onClick={() => { setQ(""); input.current?.focus() }}>Clear search</button>}
        {category && <button type="button" className="button" onClick={() => setCategory("")}>Search all categories</button>}
      </div>
    </div> : <ul id="asset-results" ref={grid} className="assets-grid" aria-label="Assets" onKeyDown={onGridKey}>
      {results.map((a) => <li key={a.id}>
        <button type="button" data-card className="asset-card" onClick={() => openAsset(a)} aria-haspopup="dialog">
          <span className="asset-thumb">
            {a.thumb && <img src={a.thumb} alt="" width={256} height={256} loading="lazy" decoding="async" />}
            <span className="asset-card-cat"><span className="sr-only">Category: </span>{titles[a.category] ?? a.category}</span>
          </span>
          <span className="asset-card-body">
            <code className="asset-card-id">{a.id}</code>
            <span className="asset-card-name">{a.name}</span>
            <span className="asset-card-licence"><span className="sr-only">Licence: </span>{a.licence}</span>
          </span>
        </button>
      </li>)}
    </ul>}
    <dialog ref={dialog} className="site-dialog asset-dialog" aria-labelledby="asset-dialog-title" onClose={() => setOpenId("")} onClick={(e) => { if (e.target === e.currentTarget) setOpenId("") }}>
      {open && <AssetDetails asset={open} title={titles[open.category] ?? open.category} onClose={() => setOpenId("")} />}
    </dialog>
  </>
}
