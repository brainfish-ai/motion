"use client"

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react"
import type { Player } from "@motion-sdk/core"
import { CopyButton } from "./copy-button"
import { track } from "@/lib/analytics"

export type PromptItem = {
  id: string
  index: number
  category: string
  title: string
  summary: string
  result: string
  features: string[]
  aspect: number
  tone: string
  interactive: string | null
  text: string
  poster: string
  scene: string
  source: string
  share: string
}
type Category = { id: string; title: string; blurb: string }

// Plays a prompt's reference scene in the real engine. The engine loads only
// when a reader presses Play, and one scene plays at a time (see PromptLibrary).
function PromptPlayer({ item, onStop }: { item: PromptItem; onStop: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState("Loading the renderer…")
  const [ready, setReady] = useState(false)
  const player = useRef<Player | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const json = await fetch(item.scene).then((r) => { if (!r.ok) throw new Error(`scene ${r.status}`); return r.text() })
        const { createPlayer } = await import("@motion-sdk/core")
        if (!alive || !canvas.current) return
        const p = await createPlayer(canvas.current, json, { autoplay: false, audio: false, maxPixelRatio: 1.5, onError: (m) => setStatus(`Renderer: ${m}`) })
        if (!alive) { p.destroy(); return }
        player.current = p
        setReady(true)
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) p.play()
        track("prompt_played", { prompt: item.id, category: item.category, backend: p.backend })
      } catch (e) {
        console.error(`prompt ${item.id} could not start:`, e)
        if (alive) setStatus("This scene needs WebGPU or WebGL2. The reference source is linked below.")
      }
    })()
    return () => { alive = false; player.current?.destroy(); player.current = null }
  }, [item])

  // Keyboard prompts: forward keys to the scene's state machines while the stage has focus.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return onStop()
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key.startsWith("Arrow") || e.key === " ") e.preventDefault()
    player.current?.key(e.key)
  }
  return (
    <div className="prompt-stage prompt-live" style={{ background: item.tone }} tabIndex={0} onKeyDown={onKeyDown} aria-label={`Live preview: ${item.title}. Press Escape to stop.`}>
      <canvas ref={canvas} className="prompt-canvas" style={{ aspectRatio: item.aspect, visibility: ready ? "visible" : "hidden" }} />
      {!ready && <p className="live-wait">{status}</p>}
      <button type="button" className="button prompt-stop" onClick={onStop}>Stop</button>
    </div>
  )
}

export function PromptLibrary({ categories, prompts }: { categories: Category[]; prompts: PromptItem[] }) {
  const [category, setCategory] = useState("all")
  const [live, setLive] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)

  // A link to #some-prompt opens that prompt's text and scrolls to it.
  useEffect(() => {
    const open = () => {
      const id = decodeURIComponent(location.hash.slice(1))
      if (!prompts.some((p) => p.id === id)) return
      setCategory("all")
      setOpened(id)
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }))
    }
    open()
    window.addEventListener("hashchange", open)
    return () => window.removeEventListener("hashchange", open)
  }, [prompts])

  const stop = useCallback(() => setLive(null), [])
  const shown = category === "all" ? prompts : prompts.filter((p) => p.category === category)
  const current = categories.find((c) => c.id === category)
  const titleOf = (id: string) => categories.find((c) => c.id === id)?.title ?? id

  return (
    <>
      <div className="prompt-toolbar">
        <div className="prompt-filters" role="group" aria-label="Filter by category">
          <button type="button" aria-pressed={category === "all"} onClick={() => { setCategory("all"); setLive(null) }}>All<sup>{prompts.length}</sup></button>
          {categories.map((c) => (
            <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => { setCategory(c.id); setLive(null); track("prompt_category", { category: c.id }) }}>
              {c.title}<sup>{prompts.filter((p) => p.category === c.id).length}</sup>
            </button>
          ))}
        </div>
      </div>
      <p className="prompt-blurb" role="status">{current ? current.blurb : `${prompts.length} prompts in ${categories.length} categories, one art direction.`}</p>
      <div className="prompt-grid">
        {shown.map((p) => (
          <article key={p.id} id={p.id} className="prompt-card">
            {live === p.id ? <PromptPlayer item={p} onStop={stop} /> : (
              <div className="prompt-stage" style={{ background: p.tone }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.poster} alt={`A frame from the ${p.title} scene`} loading="lazy" decoding="async" width={720} height={Math.round(720 / p.aspect)} />
                <button type="button" className="prompt-play" aria-label={`Play ${p.title} live`} onClick={() => setLive(p.id)}><span aria-hidden="true">▶</span> Play live</button>
              </div>
            )}
            <div className="prompt-body">
              <p className="prompt-cat"><span className="prompt-index">{String(p.index).padStart(2, "0")}</span>{titleOf(p.category)}</p>
              <h2><a href={`#${p.id}`} aria-label={`Link to ${p.title}`}>{p.title}</a></h2>
              <p className="prompt-summary">{p.summary}</p>
              <dl className="prompt-meta">
                <div><dt>You get</dt><dd>{p.result}</dd></div>
                {p.interactive && <div><dt>Try it</dt><dd>{p.interactive}</dd></div>}
                <div><dt>Uses</dt><dd><ul className="prompt-features" aria-label="Features used">{p.features.map((f) => <li key={f}>{f}</li>)}</ul></dd></div>
              </dl>
              <details className="prompt-text" open={opened === p.id || undefined}>
                <summary>Show the full prompt</summary>
                <pre tabIndex={0}>{p.text}</pre>
              </details>
              <div className="prompt-actions">
                <CopyButton text={p.text} label="Copy prompt" event="prompt_copied" props={{ prompt: p.id, category: p.category }} />
                <a className="prompt-link" href={p.share} target="_blank" rel="noopener noreferrer" onClick={() => track("prompt_shared", { prompt: p.id, category: p.category })}>Share on X <span aria-hidden="true">↗</span></a>
                <a className="prompt-link" href={p.source} target="_blank" rel="noopener noreferrer">Reference scene <span aria-hidden="true">↗</span></a>
              </div>
            </div>
          </article>
        ))}
      </div>
    </>
  )
}
