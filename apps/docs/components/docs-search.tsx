"use client"

import { useEffect, useRef, useState } from "react"

type Entry = { title: string; url: string; description?: string; text?: string }
export function DocsSearch() {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [query, setQuery] = useState("")
  const [state, setState] = useState("idle")
  async function open() {
    if (!dialog.current?.open) dialog.current?.showModal()
    input.current?.focus()
    if (entries.length || state === "loading") return
    setState("loading")
    try {
      const response = await fetch("/search-index.json")
      if (!response.ok) throw new Error("Search unavailable")
      setEntries(await response.json() as Entry[])
      setState("ready")
    } catch { setState("error") }
  }
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        void open()
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  })
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const results = entries.filter((entry) => terms.every((term) => `${entry.title} ${entry.description ?? ""} ${entry.text ?? ""}`.toLowerCase().includes(term)))
    .sort((a, b) => Number(b.title.toLowerCase().includes(query.toLowerCase())) - Number(a.title.toLowerCase().includes(query.toLowerCase())))
    .slice(0, 12)
  return <><button className="search-trigger" type="button" onClick={() => void open()} aria-label="Search the docs">Search <kbd>⌘ K</kbd></button>
    <dialog ref={dialog} className="site-dialog search-dialog" aria-labelledby="search-title" onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close() }}>
      <div className="dialog-heading"><h2 id="search-title">Search the docs</h2><button className="button" onClick={() => dialog.current?.close()}>Close</button></div>
      <label htmlFor="docs-query" className="sr-only">Search documentation</label>
      <input ref={input} id="docs-query" type="search" placeholder="Scenes, springs, streaming…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <p className="muted" role="status">{state === "loading" ? "Loading documentation…" : state === "error" ? "Search could not load. Retry or browse the docs." : `${results.length} results${results.length === 12 ? " (first 12)" : ""}`}</p>
      {state === "error" && <button className="button" onClick={() => void open()}>Retry search</button>}
      <ul className="search-results">{results.map((entry) => <li key={entry.url}><a href={entry.url} onClick={() => dialog.current?.close()}><strong>{entry.title}</strong><span>{entry.description}</span><small>{entry.url}</small></a></li>)}</ul>
      {state === "ready" && !results.length && <p>Try a shorter phrase, or <a href="/docs">browse the documentation</a>.</p>}
    </dialog></>
}
