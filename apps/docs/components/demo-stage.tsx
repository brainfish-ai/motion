"use client"

import { useEffect, useRef, useState } from "react"
import type { Player } from "@motion-sdk/core"
import type { OrbitControls } from "@motion-sdk/core/controls"
import type { GazeControls } from "@motion-sdk/core/gaze"
import { CodeEditor } from "./code-editor"

// Every demo runs live. Physics scenes make createPlayer fetch the opt-in
// physics bundle (webgpu-physics / webgl-physics) instead of authoring.
type Vec3 = [number, number, number]
interface View { position: Vec3; target: Vec3; fov?: number }
export interface DemoCard {
  id: string; title: string; category: string; description: string; href: string; poster: string
  /** Orbitable showcase: start view and limits for @motion-sdk/core/controls. */
  orbit?: View & { minDistance?: number; maxDistance?: number; maxPolar?: number; bounds?: { min: Vec3; max: Vec3 } }
  views?: (View & { label: string })[]
  /** The scene's shots drive the camera until the reader grabs it. */
  director?: boolean
  /** Eyes that follow the pointer, touch or phone tilt (@motion-sdk/core/gaze), configured by the example's `gaze` export. */
  gaze?: boolean
  credit?: { text: string; href: string; license: string; licenseHref: string; note?: string; label?: string }
}

interface Shot { duration: number; easing?: string; camera?: View; to?: View | null }
// Where the scene's shot list has the camera at time `t` (ease-in-out-sine
// shots), so grabbing the view continues from what is on screen.
function shotView(scene: { shots?: Shot[]; timeline?: { duration?: number } }, t: number): View | null {
  const shots = scene.shots ?? []
  const total = shots.reduce((a, s) => a + s.duration, 0)
  if (!total) return null
  let at = t % (scene.timeline?.duration ?? total)
  for (const s of shots) {
    if (at <= s.duration || s === shots[shots.length - 1]) {
      const a = s.camera, b = s.to ?? s.camera
      if (!a?.position || !a.target || !b?.position || !b.target) return null
      const u = Math.min(1, at / s.duration)
      const k = s.easing === "linear" ? u : (1 - Math.cos(Math.PI * u)) / 2
      const mix = (x: Vec3, y: Vec3) => x.map((v, i) => v + (y[i] - v) * k) as Vec3
      return { position: mix(a.position, b.position), target: mix(a.target, b.target), fov: (a.fov ?? 40) + ((b.fov ?? a.fov ?? 40) - (a.fov ?? 40)) * k }
    }
    at -= s.duration
  }
  return null
}

// One shared stage for every demo: a single GPU context is live at a time.
// Switching demos destroys the old player before the next one loads.
export function DemoStage({ demos }: { demos: DemoCard[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const player = useRef<Player | null>(null)
  const controls = useRef<OrbitControls | null>(null)
  const gaze = useRef<GazeControls | null>(null)
  const sceneRef = useRef<{ shots?: Shot[]; timeline?: { duration?: number } }>({})
  const grab = useRef<(() => void) | null>(null)
  const [directing, setDirecting] = useState(false)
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

  const releaseControls = () => {
    controls.current?.dispose(); controls.current = null
    gaze.current?.dispose(); gaze.current = null
    if (grab.current) { canvas.current?.removeEventListener("pointerdown", grab.current); canvas.current?.removeEventListener("wheel", grab.current); grab.current = null }
  }
  const stop = () => { generation.current++; releaseControls(); player.current?.destroy(); player.current = null; setReady(false); setPlaying(false); setDirecting(false); setTiltOn(false); setTiltAvailable(false) }
  // Hand the camera to the reader (orbit/zoom/pan), starting from `from`.
  async function attachControls(demo: DemoCard, from?: View | null) {
    const current = generation.current
    const { orbitControls } = await import("@motion-sdk/core/controls")
    if (current !== generation.current || !player.current || !canvas.current || !demo.orbit) return
    releaseControls()
    const c = orbitControls(player.current, canvas.current, { ...demo.orbit, autoRotate: 0 })
    if (from) c.flyTo(from, 0)
    controls.current = c
    setDirecting(false)
  }
  // Director mode: the scene's shots play; the first drag or scroll takes over.
  function direct(demo: DemoCard) {
    releaseControls()
    player.current?.setCamera(null)
    setDirecting(true)
    const take = () => { void attachControls(demo, shotView(sceneRef.current, player.current?.time ?? 0)) }
    grab.current = take
    canvas.current?.addEventListener("pointerdown", take, { once: true })
    canvas.current?.addEventListener("wheel", take, { once: true, passive: true })
  }
  const [tiltAvailable, setTiltAvailable] = useState(false)
  const [tiltOn, setTiltOn] = useState(false)
  async function attachGaze(demo: DemoCard) {
    const current = generation.current
    const [json, { gazeControls }] = await Promise.all([
      fetch(`/demos/${demo.id}.gaze.json`).then((r) => (r.ok ? r.json() : null)),
      import("@motion-sdk/core/gaze"),
    ])
    if (current !== generation.current || !player.current || !canvas.current || !json) return
    // Fingers on the canvas steer the eyes instead of scrolling the page.
    gaze.current = gazeControls(player.current, canvas.current, { ...json, touchAction: "none" })
    setTiltAvailable(typeof DeviceOrientationEvent !== "undefined")
  }
  async function toggleTilt() {
    const g = gaze.current
    if (!g) return
    if (tiltOn) { g.disableTilt(); setTiltOn(false); return }
    const result = await g.enableTilt()
    setTiltOn(result === "granted")
    if (result !== "granted") setStatus(result === "denied" ? "Motion access was not allowed, so the eyes follow touch instead." : "This device has no tilt sensor, so the eyes follow touch instead.")
  }
  useEffect(() => stop, [])
  useEffect(() => {
    const hide = () => { if (document.hidden) { player.current?.pause(); setPlaying(false) } }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)")
    const pause = () => { if (reduced.matches) { player.current?.pause(); setPlaying(false) } }
    document.addEventListener("visibilitychange", hide)
    reduced.addEventListener("change", pause)
    return () => { document.removeEventListener("visibilitychange", hide); reduced.removeEventListener("change", pause) }
  }, [])

  async function open(demo: DemoCard) {
    if (active?.id === demo.id && player.current) return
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
      sceneRef.current = scene
      const { width, height } = scene.canvas ?? {}
      setAspect(width > 0 && height > 0 ? width / height : 16 / 9)
      const d = Number(scene.timeline?.duration)
      setDuration(d > 0 ? d : 6)
      const { createPlayer } = await import("@motion-sdk/core")
      if (current !== generation.current || !canvas.current) return
      const instance = await createPlayer(canvas.current, json, {
        // Showcase demos are made to be zoomed into: render at up to 2x.
        autoplay: false, audio: false, maxPixelRatio: demo.orbit ? 2 : 1.5,
        onError: (message) => setStatus(`Renderer: ${message}`),
      })
      if (current !== generation.current) { instance.destroy(); return }
      player.current = instance
      setReady(true)
      if (demo.director) direct(demo)
      else if (demo.orbit) void attachControls(demo)
      if (demo.gaze) void attachGaze(demo)
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
      if (!reduced) { instance.play(); setPlaying(true) }
      setStatus(`${demo.title} · live on ${instance.backend === "webgpu" ? "WebGPU" : "WebGL2"}.${reduced ? " Reduced motion is on, so press Play to start." : ""}`)
    } catch {
      if (current === generation.current) setStatus(`${demo.title} could not start. Your browser needs WebGPU or WebGL2. You can still read and copy the source.`)
    } finally { if (current === generation.current) setLoading(false) }
  }

  function toggle() {
    if (!player.current) return
    if (playing) player.current.pause(); else player.current.play()
    setPlaying(!playing)
  }
  function seek(value: number) {
    player.current?.pause()
    player.current?.seek(value)
    setPlaying(false)
    setTime(value)
  }
  function replay() {
    seek(0)
    player.current?.play()
    setPlaying(true)
  }

  const categories = [...new Set(demos.map((d) => d.category))]
  return <>
    <div ref={stage} className="demo demos-stage" hidden={!active}>
      <div className="demo-top"><span>{active?.title ?? "Demo"}</span><a className="muted" href={active?.href}>Read the docs →</a></div>
      <div className="demo-stage" style={{ aspectRatio: aspect }}>
        <canvas ref={canvas} aria-label={active ? `${active.title}, rendered live by Motion SDK` : "Motion SDK demo"} style={{ visibility: ready ? "visible" : "hidden" }} />
        {!ready && <div className="demo-placeholder"><p>{loading ? "Loading the renderer…" : "Not running."}</p></div>}
      </div>
      <div className="demo-controls"><button type="button" className="button button-primary" disabled={!ready} onClick={toggle}>{playing ? "Pause" : "Play"}</button><button type="button" className="button" disabled={!ready} onClick={replay}>Replay</button><label>Scrub <input aria-label="Scene time" type="range" min="0" max={duration} step="0.01" value={time} disabled={!ready} onChange={(e) => seek(Number(e.target.value))} /><output>{time.toFixed(2)}s</output></label></div>
      {active?.orbit && <div className="demo-views" role="group" aria-label="Camera">
        {active.director && <button type="button" className="button" aria-pressed={directing} disabled={!ready} onClick={() => direct(active)}>Director&apos;s cut</button>}
        {active.views?.map((v) => <button key={v.label} type="button" className="button" disabled={!ready} onClick={() => { if (controls.current) controls.current.flyTo(v); else void attachControls(active, shotView(sceneRef.current, player.current?.time ?? 0)).then(() => controls.current?.flyTo(v)) }}>{v.label}</button>)}
        <span className="muted demo-hint">Drag to orbit · scroll or pinch to zoom · right-drag or shift-drag to pan · double-click to reset</span>
      </div>}
      {active?.gaze && <div className="demo-views" role="group" aria-label="Eyes">
        {tiltAvailable && <button type="button" className="button" aria-pressed={tiltOn} disabled={!ready} onClick={() => void toggleTilt()}>{tiltOn ? "Tilt on" : "Use phone tilt"}</button>}
        <span className="muted demo-hint">Move your mouse, or touch and drag on the picture: her eyes follow you</span>
      </div>}
      <div className="px-5 pb-4 demo-status" role="status">{status}</div>
      {active?.credit && <p className="px-5 pb-4 muted demo-credit">{active.credit.label ?? "Model"}: <a href={active.credit.href}>{active.credit.text}</a>, <a href={active.credit.licenseHref}>{active.credit.license}</a>. {active.credit.note ?? "Converted for the web (Draco decoded, quantized); lighting and scene by Motion SDK."}</p>}
      <details className="demos-source"><summary>Scene source</summary><CodeEditor code={source} html={highlighted} title={`${active?.id ?? "scene"}.ts`} lang="ts" copyLabel="Copy" ariaLabel="Scene source" bordered={false} /></details>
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
