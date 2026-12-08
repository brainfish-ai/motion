"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import type { Player } from "@motion-sdk/core"
import scene from "@/examples/timeline.json"
import { CodeEditor } from "./code-editor"
import { usePlayhead, type TimelineLoop } from "@/lib/playhead"
import { track } from "@/lib/analytics"

const sceneJson = JSON.stringify(scene, null, 2)
export function HomeDemo({ tsSource, tsHighlighted }: { tsSource: string; tsHighlighted?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const player = useRef<Player | null>(null)
  const generation = useRef(0)
  const [status, setStatus] = useState("Ready when you are. The engine loads only when you press Play.")
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  usePlayhead(player, playing && ready, () => (scene as { timeline?: TimelineLoop }).timeline, setTime, 3)
  useEffect(() => () => { generation.current++; player.current?.destroy(); player.current = null }, [])
  useEffect(() => {
    const hide = () => {
      if (document.hidden) { player.current?.pause(); setPlaying(false) }
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)")
    const pause = () => { if (reduced.matches) { player.current?.pause(); setPlaying(false) } }
    document.addEventListener("visibilitychange", hide)
    reduced.addEventListener("change", pause)
    return () => { document.removeEventListener("visibilitychange", hide); reduced.removeEventListener("change", pause) }
  }, [])
  async function start() {
    if (!playing) track("demo_played", { demo: "home-timeline", from: player.current ? "play" : "first_play" })
    if (player.current) {
      if (playing) player.current.pause(); else player.current.play()
      setPlaying(!playing)
      return
    }
    if (!canvas.current || loading) return
    const current = ++generation.current
    setLoading(true)
    setStatus("Loading the Motion SDK renderer…")
    try {
      const { createPlayer } = await import("@motion-sdk/core")
      if (current !== generation.current || !canvas.current) return
      const instance = await createPlayer(canvas.current, sceneJson, {
        autoplay: false, audio: false, maxPixelRatio: 1.5,
        onError: (message) => setStatus(`Renderer: ${message}`),
      })
      if (current !== generation.current) { instance.destroy(); return }
      player.current = instance
      setReady(true)
      instance.play()
      setPlaying(true)
      setStatus(`Live Motion SDK scene · ${instance.backend === "webgpu" ? "WebGPU" : "WebGL2"}. Pause or scrub to inspect the motion.`)
    } catch {
      if (current === generation.current) setStatus("The renderer could not start. Your browser needs WebGPU or WebGL2. You can still read and copy the complete scene, or retry Play.")
    } finally { if (current === generation.current) setLoading(false) }
  }
  function seek(value: number) {
    player.current?.pause()
    player.current?.seek(value)
    setPlaying(false)
    setTime(value)
  }
  return <div className="demo">
    <div className="demo-top"><span>Timeline playground</span><span className="muted">Real scene. No model call.</span></div>
    <div className="demo-body"><div className="demo-stage">
      <canvas ref={canvas} aria-label="Animated sphere rendered by Motion SDK" style={{ visibility: ready ? "visible" : "hidden", position: ready ? "relative" : "absolute" }} />
      {!ready && <div className="demo-placeholder"><svg width="180" height="120" viewBox="0 0 180 120" fill="none" aria-hidden="true"><ellipse cx="90" cy="95" rx="65" ry="13" stroke="#485368" /><circle cx="90" cy="48" r="30" stroke="#8bb8fb" strokeWidth="2" /><ellipse cx="90" cy="48" rx="12" ry="30" stroke="#8bb8fb" /><path d="M60 48h60" stroke="#8bb8fb" /></svg><p>One sphere. Three tracks.<br />Position, color, and scale.</p><p className="mt-3 text-sm text-white/60">Schematic preview — press Play for the live render.</p></div>}
    </div><CodeEditor code={tsSource} title="timeline.ts" lang="ts" copyLabel="Copy scene" ariaLabel="Complete scene TypeScript" bordered={false} className="code-editor-split" maxHeight={380}>{tsHighlighted}</CodeEditor></div>
    <div className="demo-controls"><button type="button" className="button button-primary" disabled={loading} onClick={() => void start()}>{loading ? "Loading…" : playing ? "Pause" : "Play scene"}</button><button type="button" className="button" disabled={!ready} onClick={() => { seek(0); player.current?.play(); setPlaying(true) }}>Replay</button><label>Inspect time <input aria-label="Inspect scene time" type="range" min="0" max="3" step="0.01" value={time} disabled={!ready} onChange={(e) => seek(Number(e.target.value))} /><output>{time.toFixed(2)}s</output></label></div>
    <div className="px-5 pb-4 demo-status" role="status">{status}</div>
  </div>
}
