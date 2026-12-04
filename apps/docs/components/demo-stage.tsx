"use client"

import { useEffect, useRef, useState } from "react"
import type { Player } from "@motion-sdk/core"
import { CopyButton } from "./copy-button"

// `clip`: the demo needs an engine feature the browser bundles leave out
// (physics), so the stage plays a clip the native CLI rendered from the same
// scene instead of a broken live render. The source is still the real scene.
export interface DemoCard { id: string; title: string; category: string; description: string; href: string; poster: string; clip?: string }

// One shared stage for every demo: a single GPU context is live at a time.
// Switching demos destroys the old player before the next one loads.
export function DemoStage({ demos }: { demos: DemoCard[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const player = useRef<Player | null>(null)
  const generation = useRef(0)
  const [active, setActive] = useState<DemoCard | null>(null)
  const [source, setSource] = useState("")
  const [highlighted, setHighlighted] = useState("")
  const [duration, setDuration] = useState(0)
  const [aspect, setAspect] = useState(16 / 9)
  useEffect(() => {
    if (active) stage.current?.scrollIntoView({ block: "start" })
  }, [active])
  const [status, setStatus] = useState("Pick a demo. The engine loads only when you open one.")
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [clip, setClip] = useState<string | null>(null)

  const stop = () => { generation.current++; player.current?.destroy(); player.current = null; video.current?.pause(); setClip(null); setReady(false); setPlaying(false) }
  useEffect(() => stop, [])
  useEffect(() => {
    const hide = () => { if (document.hidden) { player.current?.pause(); video.current?.pause(); setPlaying(false) } }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)")
    const pause = () => { if (reduced.matches) { player.current?.pause(); video.current?.pause(); setPlaying(false) } }
    document.addEventListener("visibilitychange", hide)
    reduced.addEventListener("change", pause)
    return () => { document.removeEventListener("visibilitychange", hide); reduced.removeEventListener("change", pause) }
  }, [])

  async function open(demo: DemoCard) {
    if (active?.id === demo.id && (player.current || clip)) return
    stop()
    const current = generation.current
    setActive(demo)
    setTime(0)
    setLoading(true)
    setStatus(`Loading ${demo.title}…`)
    setSource("")
    setHighlighted("")
    try {
      const [json, code, html] = await Promise.all([
        fetch(`/demos/${demo.id}.json`).then((r) => { if (!r.ok) throw new Error(`scene ${r.status}`); return r.text() }),
        fetch(`/demos/${demo.id}.ts.txt`).then((r) => (r.ok ? r.text() : "")),
        // Shiki HTML generated at build time by scripts/prepare.mjs from our own examples.
        fetch(`/demos/${demo.id}.html`).then((r) => (r.ok ? r.text() : "")),
      ])
      if (current !== generation.current) return
      setSource(code)
      setHighlighted(html)
      const scene = JSON.parse(json)
      const { width, height } = scene.canvas ?? {}
      setAspect(width > 0 && height > 0 ? width / height : 16 / 9)
      const d = Number(scene.timeline?.duration)
      setDuration(d > 0 ? d : 6)
      if (demo.clip) {
        setClip(demo.clip)
        setReady(true)
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
        setStatus(`${demo.title} · rendered by the motion-sdk CLI from this exact scene. Physics runs in native and CLI renders today; the browser bundles don't include it yet, so this demo plays the recorded clip.${reduced ? " Reduced motion is on, so press Play to start." : ""}`)
        if (!reduced) setPlaying(true)
        return
      }
      const { createPlayer } = await import("@motion-sdk/core")
      if (current !== generation.current || !canvas.current) return
      const instance = await createPlayer(canvas.current, json, {
        autoplay: false, audio: false, maxPixelRatio: 1.5,
        onError: (message) => setStatus(`Renderer: ${message}`),
      })
      if (current !== generation.current) { instance.destroy(); return }
      player.current = instance
      setReady(true)
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
      if (!reduced) { instance.play(); setPlaying(true) }
      setStatus(`${demo.title} · live on ${instance.backend === "webgpu" ? "WebGPU" : "WebGL2"}.${reduced ? " Reduced motion is on, so press Play to start." : ""}`)
    } catch {
      if (current === generation.current) setStatus(`${demo.title} could not start. Your browser needs WebGPU or WebGL2. You can still read and copy the source.`)
    } finally { if (current === generation.current) setLoading(false) }
  }

  function toggle() {
    if (clip && video.current) {
      if (playing) video.current.pause(); else void video.current.play()
      setPlaying(!playing)
      return
    }
    if (!player.current) return
    if (playing) player.current.pause(); else player.current.play()
    setPlaying(!playing)
  }
  function seek(value: number) {
    if (clip && video.current) {
      video.current.pause()
      video.current.currentTime = value
    }
    player.current?.pause()
    player.current?.seek(value)
    setPlaying(false)
    setTime(value)
  }
  function replay() {
    seek(0)
    if (clip) void video.current?.play(); else player.current?.play()
    setPlaying(true)
  }

  const categories = [...new Set(demos.map((d) => d.category))]
  return <>
    <div ref={stage} className="demo demos-stage" hidden={!active}>
      <div className="demo-top"><span>{active?.title ?? "Demo"}</span><a className="muted" href={active?.href}>Read the docs →</a></div>
      <div className="demo-stage" style={{ aspectRatio: aspect }}>
        <canvas ref={canvas} aria-label={active ? `${active.title}, rendered live by Motion SDK` : "Motion SDK demo"} style={{ visibility: ready && !clip ? "visible" : "hidden" }} />
        {clip && <video ref={video} key={clip} src={clip} poster={active?.poster} aria-label={`${active?.title ?? "Demo"}, rendered by the motion-sdk CLI`} muted loop playsInline autoPlay={playing} preload="auto" onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} />}
        {!ready && <div className="demo-placeholder"><p>{loading ? "Loading the renderer…" : "Not running."}</p></div>}
      </div>
      <div className="demo-controls"><button type="button" className="button button-primary" disabled={!ready} onClick={toggle}>{playing ? "Pause" : "Play"}</button><button type="button" className="button" disabled={!ready} onClick={replay}>Replay</button><label>Scrub <input aria-label="Scene time" type="range" min="0" max={duration} step="0.01" value={time} disabled={!ready} onChange={(e) => seek(Number(e.target.value))} /><output>{time.toFixed(2)}s</output></label></div>
      <div className="px-5 pb-4 demo-status" role="status">{status}</div>
      <details className="demos-source"><summary>Scene source</summary><div className="demos-code"><div className="demos-code-bar"><span className="demos-code-tab"><span className="demos-code-lang">TS</span>{active?.id}.ts</span><CopyButton text={source} label="Copy" /></div>{highlighted
        ? <div className="demos-code-body" tabIndex={0} aria-label="Scene source" dangerouslySetInnerHTML={{ __html: highlighted }} />
        : <div className="demos-code-body" tabIndex={0} aria-label="Scene source"><pre><code>{source}</code></pre></div>}</div></details>
    </div>
    {categories.map((category) => <section key={category} className="demos-group">
      <h2>{category}</h2>
      <div className="gallery demos-grid">{demos.filter((d) => d.category === category).map((demo) => <button key={demo.id} type="button" className="demos-card" aria-pressed={active?.id === demo.id} onClick={() => void open(demo)}>
        <span className="demos-poster"><img src={demo.poster} alt="" loading="lazy" onError={(e) => { e.currentTarget.hidden = true }} /><span className="demos-play" aria-hidden="true">▶</span></span>
        <span className="demos-title">{demo.title}</span>
        <span className="demos-desc">{demo.description}</span>
      </button>)}</div>
    </section>)}
  </>
}
