"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { Player } from "@motion-sdk/core"
import { morphTweener, pointerFollow, runAction, type LiveConfig, type LiveControl } from "@/lib/live"
import { track } from "@/lib/analytics"

// A live, interactive example next to the API it shows: examples/ts/live/<id>.ts
// rendered by the real engine, with the controls from its `live` export. The
// engine loads only once the example scrolls into view, pauses off screen and
// is released after a while away, so a page with several stays light.

export function LiveExample({ id, caption }: { id: string; caption?: string }) {
  const box = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const player = useRef<Player | null>(null)
  const reported = useRef(false)
  const cleanups = useRef<(() => void)[]>([])
  const tween = useRef<ReturnType<typeof morphTweener> | null>(null)
  const generation = useRef(0)
  const starting = useRef(false)
  const [config, setConfig] = useState<LiveConfig | null>(null)
  const [values, setValues] = useState<Record<string, number>>({})
  const [actionAt, setActionAt] = useState(-1)
  const [aspect, setAspect] = useState(16 / 9)
  const [bg, setBg] = useState<string | undefined>()
  const [status, setStatus] = useState("Loads when it scrolls into view.")
  const [ready, setReady] = useState(false)
  const [inView, setInView] = useState(false)
  const [html, setHtml] = useState("")
  const [native, setNative] = useState(false)
  // Phones without element full screen (iPhone Safari) get a fixed overlay instead.
  const [theater, setTheater] = useState(false)
  const full = native || theater

  const stop = useCallback(() => {
    generation.current++
    starting.current = false
    for (const c of cleanups.current.splice(0)) c()
    tween.current?.dispose(); tween.current = null
    player.current?.destroy(); player.current = null
    setReady(false)
  }, [])

  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === "undefined") { setInView(true); return }
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { rootMargin: "200px 0px" })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const start = useCallback(async () => {
    const current = ++generation.current
    starting.current = true
    setStatus("Loading the renderer…")
    try {
      const [json, cfg, source] = await Promise.all([
        fetch(`/live/${id}.json`).then((r) => { if (!r.ok) throw new Error(`scene ${r.status}`); return r.text() }),
        fetch(`/live/${id}.live.json`).then((r): Promise<LiveConfig> | LiveConfig => (r.ok ? r.json() : {})),
        fetch(`/live/${id}.html`).then((r) => (r.ok ? r.text() : "")),
      ])
      if (current !== generation.current) return
      const scene = JSON.parse(json)
      const { width, height } = scene.canvas ?? {}
      setAspect(width > 0 && height > 0 ? width / height : 16 / 9)
      const b = scene.environment?.background
      setBg(typeof b?.solid === "string" ? b.solid : b?.radial_gradient ? `radial-gradient(circle at 50% 45%, ${b.radial_gradient.inner}, ${b.radial_gradient.outer})` : undefined)
      setConfig(cfg)
      setHtml(source)
      const { createPlayer } = await import("@motion-sdk/core")
      if (current !== generation.current || !canvas.current) return
      const p = await createPlayer(canvas.current, json, { autoplay: false, audio: false, maxPixelRatio: 1.5, onError: (m) => setStatus(`Renderer: ${m}`) })
      if (current !== generation.current) { p.destroy(); return }
      player.current = p
      tween.current = morphTweener(p)
      const v: Record<string, number> = {}
      for (const c of cfg.controls ?? []) {
        const key = c.kind === "morph" ? `${c.node}/${c.target}` : c.path
        v[key] = c.value ?? 0
        if (c.kind === "morph") p.setMorphWeights(c.node, { [c.target]: c.value ?? 0 })
      }
      setValues(v)
      if (cfg.pointer) cleanups.current.push(pointerFollow(p, canvas.current, cfg.pointer))
      if (cfg.orbit) {
        const { orbitControls } = await import("@motion-sdk/core/controls")
        if (current !== generation.current || !canvas.current) return
        const o = orbitControls(p, canvas.current, { ...cfg.orbit, autoRotate: 0 })
        cleanups.current.push(() => o.dispose())
      }
      if (cfg.actions?.list.length) { runAction(p, tween.current, cfg.actions.list[0], 0); setActionAt(0) }
      setReady(true)
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
      if (!reduced) p.play()
      if (!reported.current) { reported.current = true; track("live_example_started", { example: id, backend: p.backend }) }
      setStatus(`Live on ${p.backend === "webgpu" ? "WebGPU" : "WebGL2"}.${reduced ? " Reduced motion is on: the scene is paused." : ""}`)
    } catch (e) {
      console.error(`live example ${id} could not start:`, e)
      if (current === generation.current) setStatus("This example needs WebGPU or WebGL2. The source is below.")
    } finally {
      if (current === generation.current) starting.current = false
    }
  }, [id])

  // Start on screen; pause off screen; release after 20 s away.
  useEffect(() => {
    if (inView) {
      if (!player.current && !starting.current) void start()
      else player.current?.play()
      return
    }
    player.current?.pause()
    const t = window.setTimeout(() => { if (player.current && !document.fullscreenElement) { stop(); setStatus("Paused off screen. It starts again when you scroll back.") } }, 20000)
    return () => clearTimeout(t)
  }, [inView, start, stop])
  useEffect(() => stop, [stop])

  useEffect(() => {
    const onChange = () => setNative(document.fullscreenElement === stageRef.current)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setTheater(false) }
    document.addEventListener("fullscreenchange", onChange)
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("fullscreenchange", onChange); document.removeEventListener("keydown", onKey) }
  }, [])
  const toggleFull = () => {
    if (theater) return setTheater(false)
    if (document.fullscreenElement) return void document.exitFullscreen().catch(() => {})
    const stage = stageRef.current
    if (stage?.requestFullscreen) void stage.requestFullscreen().catch(() => setTheater(true))
    else setTheater(true)
  }

  const set = (c: LiveControl, value: number) => {
    const p = player.current
    if (!p) return
    if (c.kind === "morph") {
      setValues((v) => ({ ...v, [`${c.node}/${c.target}`]: value }))
      p.setMorphWeights(c.node, { [c.target]: value })
    } else {
      setValues((v) => ({ ...v, [c.path]: value }))
      p.patch({ op: "replace", path: c.path, value })
    }
  }
  const act = (i: number) => {
    const a = config?.actions?.list[i]
    if (!a || !player.current || !tween.current) return
    runAction(player.current, tween.current, a, config?.actions?.ease)
    track("demo_action", { example: id, action: a.label })
    setActionAt(i)
  }

  return (
    <figure ref={box} className="live-example" data-ready={ready || undefined}>
      <div ref={stageRef} className="live-stage" style={{ background: bg ?? "#0b0d12" }} data-full={full || undefined} data-theater={theater || undefined}>
        <div className="live-canvas" style={{ aspectRatio: aspect }}>
          <canvas ref={canvas} aria-label={`Live example: ${caption ?? id}`} style={{ visibility: ready ? "visible" : "hidden", touchAction: config?.orbit ? "none" : undefined }} />
          {!ready && <p className="live-wait">{status}</p>}
        </div>
        <button type="button" className="live-full" onClick={toggleFull} aria-pressed={full} aria-label={full ? "Exit full screen" : "Full screen"} title={full ? "Exit full screen (Esc)" : "Full screen"}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{full ? <path d="M8 3v5H3M12 17v-5h5M8 17v-5H3M12 3v5h5" /> : <path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" />}</svg>
        </button>
      </div>
      {(config?.actions || config?.controls?.length) && (
        <div className="live-controls">
          {config?.actions && (
            <div className="live-actions" role="group" aria-label="Actions">
              {config.actions.list.map((a, i) => (
                <button key={a.label} type="button" className="button" aria-pressed={actionAt === i} disabled={!ready} onClick={() => act(i)}>{a.label}</button>
              ))}
            </div>
          )}
          {config?.controls?.map((c) => {
            const key = c.kind === "morph" ? `${c.node}/${c.target}` : c.path
            const min = c.min ?? 0, max = c.max ?? 1
            const step = c.kind === "range" ? (c.step ?? 0.01) : 0.01
            const v = values[key] ?? c.value ?? 0
            return (
              <label key={key} className="live-slider">
                <span>{c.label}</span>
                <input type="range" min={min} max={max} step={step} value={v} disabled={!ready} onChange={(e) => set(c, Number(e.target.value))} />
                <output>{step >= 1 ? v.toFixed(0) : v.toFixed(2)}{c.kind === "range" && c.unit ? ` ${c.unit}` : ""}</output>
              </label>
            )
          })}
        </div>
      )}
      <figcaption className="live-caption">
        {config?.hint && <span>{config.hint} </span>}
        <span className="muted">{ready ? status : ""} Source: <a href={`https://github.com/brainfish-ai/motion/blob/main/examples/ts/live/${id}.ts`}><code>examples/ts/live/{id}.ts</code></a></span>
      </figcaption>
      {html && (
        <details className="live-source">
          <summary>Scene source</summary>
          <div className="live-code" dangerouslySetInnerHTML={{ __html: html }} />
        </details>
      )}
    </figure>
  )
}
