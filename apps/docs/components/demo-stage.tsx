"use client"

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react"
import type { Player } from "@motion-sdk/core"
import type { OrbitControls } from "@motion-sdk/core/controls"
import type { GazeControls } from "@motion-sdk/core/gaze"
import { CodeEditor } from "./code-editor"
import { FilmStrip, type FilmTimelineData } from "./film-strip"
import { morphTweener, pointerFollow, runAction, type ActionsConfig, type PointerConfig } from "@/lib/live"
import { usePlayhead, type TimelineLoop } from "@/lib/playhead"
import { track } from "@/lib/analytics"
import { walkControls, type WalkConfig, type WalkControls } from "@/lib/walk"
import { WalkPad } from "@/components/walk-pad"
import type { TriptychPlayer } from "@/lib/triptych"
import type { ControlNetView, TriptychConfig } from "@/lib/indian-dance-scene"

// Every demo runs live. Physics scenes make createPlayer fetch the opt-in
// physics bundle (webgpu-physics / webgl-physics) instead of authoring.
type ExpandMode = "none" | "native" | "theater"

// Full screen for the stage. The Fullscreen API where the browser allows it on
// an element (desktop browsers, Android Chrome); otherwise a fixed-position
// "theater" overlay that fills the window (iPhone Safari has no element
// fullscreen). Esc leaves both.
function useStageFullscreen(stage: RefObject<HTMLDivElement | null>) {
  const [mode, setMode] = useState<ExpandMode>("none")
  const modeRef = useRef<ExpandMode>("none")
  modeRef.current = mode
  const set = (m: ExpandMode) => { modeRef.current = m; setMode(m) }
  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    set("none")
  }, [])
  const enter = useCallback(() => {
    const el = stage.current
    if (!el) return
    const native = document.fullscreenEnabled && typeof el.requestFullscreen === "function"
    if (native) {
      el.requestFullscreen({ navigationUI: "hide" }).then(() => set("native")).catch(() => set("theater"))
    } else set("theater")
  }, [stage])
  // Decide from the browser's own state first, so a stale React state (a slow
  // frame, or Esc handled by the browser) can never invert the toggle.
  const toggle = useCallback(() => {
    const native = !!document.fullscreenElement && document.fullscreenElement === stage.current
    if (native || modeRef.current === "theater") exit(); else enter()
  }, [enter, exit, stage])
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement && modeRef.current === "native") set("none") }
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && modeRef.current === "theater") set("none") }
    document.addEventListener("fullscreenchange", onChange)
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("fullscreenchange", onChange); document.removeEventListener("keydown", onKey) }
  }, [])
  // Theater: keep the page behind from scrolling.
  useEffect(() => {
    if (mode !== "theater") return
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = prev }
  }, [mode])
  const theater = useCallback(() => { if (modeRef.current === "none") set("theater") }, [])
  return { mode, expanded: mode !== "none", toggle, exit, theater }
}

function ExpandIcon({ exit }: { exit: boolean }) {
  return <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {exit
      ? <path d="M8 3v5H3M12 17v-5h5M8 17v-5H3M12 3v5h5" />
      : <path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" />}
  </svg>
}


// The bars beside a picture that does not fill the viewport take the scene's
// own background colour, so they read as part of the scene, not empty space.
function backgroundCss(bg: unknown): string | undefined {
  if (typeof bg === "string") return bg === "transparent" ? undefined : bg
  if (!bg || typeof bg !== "object") return undefined
  const b = bg as Record<string, unknown>
  if (typeof b.solid === "string") return b.solid
  const lin = b.linear_gradient as { from?: string; to?: string; angle?: number } | undefined
  if (lin?.from && lin.to) return `linear-gradient(${(lin.angle ?? 180) + 180}deg, ${lin.from}, ${lin.to})`
  const rad = b.radial_gradient as { inner?: string; outer?: string } | undefined
  if (rad?.inner && rad.outer) return `radial-gradient(circle at 50% 45%, ${rad.inner}, ${rad.outer})`
  const sky = b.sky as { zenith?: string; horizon?: string } | undefined
  if (sky?.zenith && sky.horizon) return `linear-gradient(to bottom, ${sky.zenith}, ${sky.horizon})`
  return undefined
}

type Vec3 = [number, number, number]
interface View { position: Vec3; target: Vec3; fov?: number }
export interface DemoCard {
  id: string; title: string; category: string; description: string; href: string; poster: string
  /** Width / height of the scene: sizes the poster and stage before the scene loads (default 16/9). */
  aspect?: number
  /** One line shown under the stage. */
  caption?: string
  /** Orbitable showcase: start view and limits for @motion-sdk/core/controls. */
  orbit?: View & { minDistance?: number; maxDistance?: number; maxPolar?: number; bounds?: { min: Vec3; max: Vec3 } }
  views?: (View & { label: string })[]
  /** The scene's shots drive the camera until the reader grabs it. */
  director?: boolean
  /** Eyes that follow the pointer, touch or phone tilt (@motion-sdk/core/gaze), configured by the example's `gaze` export. */
  gaze?: boolean
  /** Empties that follow the pointer (the example's `pointer` export), e.g. a `look_at` target. */
  pointer?: boolean
  /** Buttons that patch the scene and ease shape keys (the example's `actions` export). */
  actions?: boolean
  /** Multi-scene tabs that `player.load` sibling scenes (the example's `scenes` export). */
  scenes?: boolean
  /** One line beside the controls: what to try. */
  hint?: string
  /** A film made with film(): show its shot and beat strip (the example's `timeline` export). */
  film?: boolean
  /** Uses the opt-in @motion-sdk/core/fur bundle (shell/fin fur, meshopt, wireframe). */
  fur?: boolean
  /** Three lockstepped @motion-sdk/core/controlnet panels (the example's `triptych` export, lib/triptych.ts). */
  triptych?: boolean
  /** First-person walk on a route (the example's `walk` export, lib/walk.ts): drag to look, arrows or WASD to walk. */
  walk?: boolean
  /** Music played in step with the scene clock; off until the reader turns sound on. */
  music?: string
  credit?: { text: string; href: string; author?: { name: string; handle: string; href: string }; license: string; licenseHref: string; note?: string; label?: string }
  /** A film rendered by the CLI, played in a native <video> with its own controls; the engine never loads. */
  video?: { src: string; poster: string; width: number; height: number }
  /** Public source folder for demos that are not a typed example. */
  source?: string
  /** How the demo was made: label and value rows under the stage (`code` in backticks). */
  facts?: [string, string][]
}

// Backtick spans in a fact become <code>.
function factText(text: string) {
  return text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))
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
export function DemoStage({ demos, initialId }: { demos: DemoCard[]; initialId?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  // Triptych demos: three panel canvases; orbit and grab listen on their row.
  const triptychBox = useRef<HTMLDivElement>(null)
  const panelCanvases = useRef<(HTMLCanvasElement | null)[]>([])
  const [triptych, setTriptych] = useState<TriptychConfig | null>(null)
  const [botView, setBotView] = useState<ControlNetView>("clay")
  /** Left panel: photorealistic X-launch clip (default) or the dressed 3D figure. */
  const [humanMode, setHumanMode] = useState<"video" | "figure">("video")
  const humanVideoSharp = useRef<HTMLVideoElement>(null)
  const humanVideoBlur = useRef<HTMLVideoElement>(null)
  const [labelsOn, setLabelsOn] = useState(true)
  const [recording, setRecording] = useState(false)
  const inputEl = (): HTMLElement | null => (triptychBox.current && player.current && "players" in player.current ? triptychBox.current : canvas.current)
  const video = useRef<HTMLVideoElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const player = useRef<Player | null>(null)
  const controls = useRef<OrbitControls | null>(null)
  const gaze = useRef<GazeControls | null>(null)
  const sceneRef = useRef<{ shots?: Shot[]; timeline?: TimelineLoop }>({})
  const grab = useRef<(() => void) | null>(null)
  const [directing, setDirecting] = useState(false)
  const generation = useRef(0)
  const [active, setActive] = useState<DemoCard | null>(null)
  const [source, setSource] = useState("")
  const [highlighted, setHighlighted] = useState("")
  const [duration, setDuration] = useState(0)
  const [aspect, setAspect] = useState(16 / 9)
  const [sceneBg, setSceneBg] = useState<string | undefined>(undefined)
  // The stage always shows a demo: the one in the page path (/demos/<id>), the
  // one in the URL hash (/demos#<id>), or the first one.
  // Its poster is shown until the engine has loaded.
  const [linked, setLinked] = useState<DemoCard | null>(() => demos.find((d) => d.id === initialId) ?? null)
  const [theaterLinked, setTheaterLinked] = useState(false)
  const shown = active ?? linked ?? demos[0]
  // The poster is shown at the demo's own aspect until its scene (which carries the canvas size) loads.
  useEffect(() => { setAspect(shown.aspect ?? (shown.video ? shown.video.width / shown.video.height : 16 / 9)) }, [shown.id, shown.aspect, shown.video])
  const fs = useStageFullscreen(stage)
  // Lazy: the engine (and its wasm bundle) loads only once the stage is on
  // screen, and a running demo pauses while the stage is scrolled out of view.
  const [inView, setInView] = useState(false)
  const wantPlay = useRef(false)
  const autoPaused = useRef(false)
  const loadedId = useRef<string | null>(null)
  useEffect(() => {
    const el = stage.current
    if (!el || typeof IntersectionObserver === "undefined") { setInView(true); return }
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: "120px 0px" })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  const [status, setStatus] = useState("The engine loads when the stage is on screen.")
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [filmData, setFilmData] = useState<FilmTimelineData | null>(null)
  // The scrub readout follows playback, not only seeks.
  usePlayhead(player, playing && ready, () => sceneRef.current.timeline, setTime, duration)
  // Music (demos with `music`): an <audio> element kept in step with the
  // scene clock. Browsers only start sound after a click, so it starts off.
  const music = useRef<HTMLAudioElement>(null)
  const [soundOn, setSoundOn] = useState(false)
  // Walk mode (demos with `walk`): the first drag or key hands the camera over.
  const walk = useRef<WalkControls | null>(null)
  const [walking, setWalking] = useState(false)
  // Touch screens (phones and tablets) get an on-screen walk pad and a touch hint.
  const [touchUi, setTouchUi] = useState(false)
  useEffect(() => {
    const mq = matchMedia("(pointer: coarse)")
    const update = () => setTouchUi(mq.matches)
    update()
    mq.addEventListener("change", update)
    return () => mq.removeEventListener("change", update)
  }, [])
  async function attachWalk(demo: DemoCard) {
    const current = generation.current
    const cfg: WalkConfig | null = await fetch(`/demos/${demo.id}.walk.json`).then((r) => (r.ok ? r.json() : null))
    if (current !== generation.current || !player.current || !canvas.current || !cfg) return
    walk.current?.dispose()
    walk.current = walkControls(player.current, canvas.current, cfg, () => player.current?.time ?? 0, () => {
      setWalking(true)
      track("demo_walk", { demo: demo.id })
      // The scene keeps playing under the walk (the torch flickers), so make sure it runs.
      if (player.current) { player.current.play(); setPlaying(true) }
    })
  }
  function guided() {
    walk.current?.dispose(); walk.current = null
    setWalking(false)
    if (shown?.walk) void attachWalk(shown)
  }
  useEffect(() => {
    const a = music.current
    if (!a) return
    if (!soundOn || !playing || !ready) { a.pause(); return }
    if (Math.abs(a.currentTime - time) > 0.3) a.currentTime = time
    if (a.paused && !(a.duration <= time)) void a.play().catch(() => setSoundOn(false))
  }, [soundOn, playing, ready, time, shown?.music])

  const follow = useRef<(() => void) | null>(null)
  const tween = useRef<ReturnType<typeof morphTweener> | null>(null)
  const attractTimer = useRef(0)
  const [actionCfg, setActionCfg] = useState<ActionsConfig | null>(null)
  const [actionAt, setActionAt] = useState(-1)
  type SceneTab = { id: string; label: string; description?: string; scene: Record<string, unknown> }
  type ScenesConfig = { default?: string; list: SceneTab[] }
  const [scenesCfg, setScenesCfg] = useState<ScenesConfig | null>(null)
  const [sceneAt, setSceneAt] = useState(0)
  const sceneAtRef = useRef(0)
  const releaseLive = () => {
    follow.current?.(); follow.current = null
    tween.current?.dispose(); tween.current = null
    clearInterval(attractTimer.current); attractTimer.current = 0
    setActionCfg(null); setActionAt(-1)
    setScenesCfg(null); setSceneAt(0); sceneAtRef.current = 0
  }
  const releaseControls = () => {
    controls.current?.dispose(); controls.current = null
    gaze.current?.dispose(); gaze.current = null
    if (grab.current) { const el = inputEl(); el?.removeEventListener("pointerdown", grab.current); el?.removeEventListener("wheel", grab.current); grab.current = null }
  }
  const stop = () => { generation.current++; walk.current?.dispose(); walk.current = null; setWalking(false); releaseControls(); releaseLive(); player.current?.destroy(); player.current = null; setReady(false); setPlaying(false); setDirecting(false); setTiltOn(false); setTiltAvailable(false) }
  // Hand the camera to the reader (orbit/zoom/pan), starting from `from`.
  async function attachControls(demo: DemoCard, from?: View | null) {
    const current = generation.current
    const { orbitControls } = await import("@motion-sdk/core/controls")
    const el = inputEl()
    if (current !== generation.current || !player.current || !el || !demo.orbit) return
    releaseControls()
    const c = orbitControls(player.current, el, { ...demo.orbit, autoRotate: 0 })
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
    inputEl()?.addEventListener("pointerdown", take, { once: true })
    inputEl()?.addEventListener("wheel", take, { once: true, passive: true })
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
  // Pointer follow and mood buttons, configured by the example's `pointer`
  // and `actions` exports (see lib/live.ts).
  async function attachLive(demo: DemoCard) {
    const current = generation.current
    const [ptr, acts] = await Promise.all([
      demo.pointer ? fetch(`/demos/${demo.id}.pointer.json`).then((r) => (r.ok ? (r.json() as Promise<PointerConfig>) : null)) : null,
      demo.actions ? fetch(`/demos/${demo.id}.actions.json`).then((r) => (r.ok ? (r.json() as Promise<ActionsConfig>) : null)) : null,
    ])
    const p = player.current
    if (current !== generation.current || !p || !canvas.current) return
    if (ptr) follow.current = pointerFollow(p, canvas.current, ptr)
    if (acts?.list.length) {
      tween.current = morphTweener(p)
      setActionCfg(acts)
      let at = 0
      const play = (i: number) => { if (player.current && tween.current) { runAction(player.current, tween.current, acts.list[i], acts.ease); setActionAt(i) } }
      play(0)
      if (acts.attract && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        attractTimer.current = window.setInterval(() => { at = (at + 1) % acts.list.length; play(at) }, acts.attract * 1000)
    }
  }
  function pickAction(i: number) {
    clearInterval(attractTimer.current); attractTimer.current = 0
    const a = actionCfg?.list[i]
    if (!a || !player.current || !tween.current) return
    track("demo_action", { demo: shown?.id, action: a.label })
    runAction(player.current, tween.current, a, actionCfg?.ease)
    setActionAt(i)
  }
  // Multi-scene demos: keep the GPU device and swap the document via player.load.
  function pickScene(i: number) {
    const cfg = scenesCfg
    const entry = cfg?.list[i]
    const p = player.current
    if (!cfg || !entry || !p || i === sceneAtRef.current) return
    track("demo_action", { demo: shown?.id, action: `scene-${entry.id}` })
    sceneAtRef.current = i
    setSceneAt(i)
    const next = entry.scene
    sceneRef.current = next as { shots?: Shot[]; timeline?: TimelineLoop }
    const d = Number((next.timeline as { duration?: number } | undefined)?.duration)
    setDuration(d > 0 ? d : 6)
    setSceneBg(backgroundCss((next.environment as { background?: unknown } | undefined)?.background))
    setStatus(`${entry.label} · ${entry.description ?? "live inverted physics"}`)
    p.load(next as never)
    p.seek(0)
    setTime(0)
    // Re-apply the active view-mode patch after the document swap.
    if (actionCfg?.list.length && tween.current) {
      const ai = actionAt >= 0 ? actionAt : 0
      runAction(p, tween.current, actionCfg.list[ai], actionCfg.ease)
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
    if (!reduced) { p.play(); setPlaying(true) }
    else { p.pause(); setPlaying(false) }
    // Orbit stays attached; fly back to the demo overview so each vignette starts framed.
    if (shown?.orbit && shown.views?.[0] && controls.current) controls.current.flyTo(shown.views[0], 0.45)
  }
  useEffect(() => {
    if (!actionCfg) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return
      const i = actionCfg.list.findIndex((a) => a.key === e.key)
      if (i >= 0) pickAction(i)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionCfg])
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
    if ((active?.id ?? demos[0]?.id) === demo.id && player.current) return
    stop()
    const current = generation.current
    loadedId.current = demo.id
    setActive(demo)
    setTime(0)
    setSource("")
    setHighlighted("")
    setFilmData(null)
    setTriptych(null)
    setBotView("clay")
    setHumanMode("video")
    if (demo.video) {
      setSceneBg("#000")
      setStatus(`${demo.title} · a film rendered by Motion SDK.`)
      return
    }
    setLoading(true)
    setStatus(`Loading ${demo.title}…`)
    try {
      const [json, code, html] = await Promise.all([
        fetch(`/demos/${demo.id}.json`).then((r) => { if (!r.ok) throw new Error(`scene ${r.status}`); return r.text() }),
        fetch(`/demos/${demo.id}.ts.txt`).then((r) => (r.ok ? r.text() : "")),
        // Shiki HTML generated at build time by scripts/prepare.mjs from our own examples.
        fetch(`/demos/${demo.id}.code.html`).then((r) => (r.ok ? r.text() : "")),
      ])
      if (current !== generation.current) return
      if (demo.film) void fetch(`/demos/${demo.id}.film.json`).then((r) => (r.ok ? r.json() : null)).then((f: FilmTimelineData | null) => { if (current === generation.current) setFilmData(f) })
      setSource(code)
      setHighlighted(html)
      const scene = JSON.parse(json)
      sceneRef.current = scene
      const { width, height } = scene.canvas ?? {}
      setAspect(width > 0 && height > 0 ? width / height : 16 / 9)
      setSceneBg(backgroundCss(scene.environment?.background))
      const d = Number(scene.timeline?.duration)
      setDuration(d > 0 ? d : 6)
      const playerOpts = {
        // Showcase demos are made to be zoomed into: render at up to 2x.
        autoplay: false, audio: false, maxPixelRatio: demo.orbit ? 2 : 1.5,
        // ?renderer=webgl2 (or webgpu) forces a backend, to compare on a device.
        ...(["webgl2", "webgpu"].includes(new URLSearchParams(location.search).get("renderer") ?? "") ? { backend: new URLSearchParams(location.search).get("renderer") as "webgl2" | "webgpu" } : {}),
        onError: (message: string) => setStatus(`Renderer: ${message}`),
      }
      const cfg: TriptychConfig | null = demo.triptych
        ? await fetch(`/demos/${demo.id}.triptych.json`).then((r) => { if (!r.ok) throw new Error(`triptych ${r.status}`); return r.json() })
        : null
      if (cfg) {
        if (current !== generation.current) return
        setTriptych(cfg)
        setBotView(cfg.panels[1]?.view ?? "clay")
        // Wait for React to mount the three panel canvases.
        await new Promise((r) => requestAnimationFrame(r))
      }
      const durationSec = Number(scene.timeline?.duration) > 0 ? Number(scene.timeline.duration) : (cfg ? Number(cfg.human?.timeline?.duration) || 8 : 6)
      const instance: Player = cfg
        ? await import("@/lib/triptych").then(({ TriptychPlayer }) => {
            const canvases = panelCanvases.current.slice(0, cfg.panels.length)
            if (current !== generation.current || canvases.some((c) => !c)) return null as unknown as Player
            return TriptychPlayer.create(canvases as HTMLCanvasElement[], { human: JSON.stringify(cfg.human), studio: JSON.stringify(cfg.studio) }, cfg.panels, { ...playerOpts, maxPixelRatio: 1.5, duration: durationSec }) as unknown as Promise<Player>
          })
        : demo.fur
        ? await import("@motion-sdk/core/fur").then(({ createFurPlayer }) => {
            if (current !== generation.current || !canvas.current) return null as unknown as Player
            return createFurPlayer(canvas.current, json, playerOpts) as unknown as Player
          })
        : await import("@motion-sdk/core").then(({ createPlayer }) => {
            if (current !== generation.current || !canvas.current) return null as unknown as Player
            return createPlayer(canvas.current, json, playerOpts)
          })
      if (!instance) return
      if (current !== generation.current) { instance.destroy(); return }
      player.current = instance
      setReady(true)
      if (demo.director) direct(demo)
      else if (demo.orbit) void attachControls(demo)
      if (demo.gaze) void attachGaze(demo)
      if (demo.pointer || demo.actions) void attachLive(demo)
      if (demo.walk) void attachWalk(demo)
      if (demo.scenes) {
        const sc: ScenesConfig | null = await fetch(`/demos/${demo.id}.scenes.json`).then((r) => (r.ok ? r.json() : null))
        if (current === generation.current && sc?.list?.length) {
          setScenesCfg(sc)
          const start = Math.max(0, sc.list.findIndex((s) => s.id === sc.default))
          const at = start >= 0 ? start : 0
          sceneAtRef.current = at
          setSceneAt(at)
        }
      }
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
      if (!reduced) { instance.play(); setPlaying(true) }
      track("demo_loaded", { demo: demo.id, backend: instance.backend, autoplay: !reduced })
      setStatus(`${demo.title} · live on ${instance.backend === "webgpu" ? "WebGPU" : "WebGL2"}.${reduced ? " Reduced motion is on, so press Play to start." : ""}`)
    } catch (e) {
      console.error(`${demo.title} could not start:`, e)
      if (current === generation.current) setStatus(`${demo.title} could not start. Your browser needs WebGPU or WebGL2. You can still read and copy the source.`)
    } finally { if (current === generation.current) setLoading(false) }
  }

  function toggle() {
    if (!player.current) return
    if (playing) player.current.pause(); else player.current.play()
    if (!playing) track("demo_played", { demo: shown?.id, from: "play" })
    setPlaying(!playing)
  }
  function seek(value: number) {
    player.current?.pause()
    player.current?.seek(value)
    setPlaying(false)
    setTime(value)
  }
  // Jump to a shot, beat or clip and keep playing if it was playing.
  function jump(value: number) {
    const was = playing
    seek(value)
    if (was) { player.current?.play(); setPlaying(true) }
  }
  function replay() {
    track("demo_played", { demo: shown?.id, from: "replay" })
    seek(0)
    player.current?.play()
    setPlaying(true)
  }
  // Short canvas click (no drag) re-triggers the beat on multi-scene demos.
  useEffect(() => {
    if (!shown?.scenes || !ready) return
    const el = canvas.current
    if (!el) return
    let down: { x: number; y: number; t: number } | null = null
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() } }
    const onUp = (e: PointerEvent) => {
      if (!down) return
      const dt = performance.now() - down.t
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down = null
      if (dt < 350 && dist < 6) replay()
    }
    el.addEventListener("pointerdown", onDown)
    el.addEventListener("pointerup", onUp)
    return () => { el.removeEventListener("pointerdown", onDown); el.removeEventListener("pointerup", onUp) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.scenes, ready, shown?.id])

  const categories = [...new Set(demos.map((d) => d.category))]

  // Load the shown demo once the stage is on screen. When it leaves the
  // screen it pauses, and after a while off screen its player is released
  // (the poster shows again) so nothing renders while you read the page.
  useEffect(() => {
    if (!shown) return
    if (inView) {
      if (loadedId.current !== shown.id) void open(shown)
      else if (autoPaused.current && wantPlay.current && player.current) { player.current.play(); setPlaying(true) }
      autoPaused.current = false
      return
    }
    if (player.current && wantPlay.current) { player.current.pause(); setPlaying(false); autoPaused.current = true }
    const t = window.setTimeout(() => { if (player.current && !document.fullscreenElement) { stop(); loadedId.current = null; setStatus("Paused off screen. It starts again when you scroll back.") } }, 20000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView, shown?.id])
  useEffect(() => { if (!autoPaused.current) wantPlay.current = playing }, [playing])
  // Films pause when scrolled away, like live demos, and wait for the reader to resume.
  useEffect(() => { if (!inView) video.current?.pause() }, [inView])

  // Deep links: /demos#<demo-id> opens that demo; /demos?theater=1#<demo-id>
  // also opens it expanded (the "Open expanded" link).
  useEffect(() => {
    const pick = () => {
      const id = decodeURIComponent(location.hash.slice(1))
      const d = demos.find((x) => x.id === id)
      if (d) { setActive(null); setLinked(d) }
    }
    pick()
    // Browsers only allow the Fullscreen API from a click, so a linked
    // "open expanded" uses the theater overlay straight away.
    if (new URLSearchParams(location.search).get("theater") === "1") setTheaterLinked(true)
    addEventListener("hashchange", pick)
    return () => removeEventListener("hashchange", pick)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Choose a demo from the picker or the cards: update the URL and bring the
  // stage into view if it is off screen.
  function choose(demo: DemoCard) {
    track("demo_opened", { demo: demo.id, category: demo.category, from: "picker" })
    void open(demo)
    history.replaceState(null, "", initialId ? `/demos/${demo.id}` : `#${demo.id}`)
    const el = stage.current
    if (el) {
      const r = el.getBoundingClientRect()
      if (r.top < 64 || r.bottom > innerHeight) el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    }
  }

  // Record mode (triptych demos): the stage fills the screen with only the
  // three panels and their labels, for a clean 16:9 screen capture.
  // R toggles it, L toggles the labels, Esc leaves. ?record=1 (and labels=0)
  // opens a linked demo that way.
  function toggleRecord() {
    if (!recording) { track("demo_record", { demo: shown?.id }); setRecording(true); if (!fs.expanded) fs.toggle() }
    else { setRecording(false); if (fs.expanded) fs.exit() }
  }
  useEffect(() => { if (!fs.expanded) setRecording(false) }, [fs.expanded])
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    if (q.get("labels") === "0") setLabelsOn(false)
    if (q.get("record") === "1" && shown?.triptych) { setRecording(true); fs.theater() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!shown?.triptych) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return
      if (e.key === "r" || e.key === "R") { e.preventDefault(); toggleRecord() }
      else if (e.key === "l" || e.key === "L") setLabelsOn((v) => !v)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.triptych, recording, fs.expanded])
  function pickBotView(view: ControlNetView) {
    const p = player.current as unknown as TriptychPlayer | null
    if (!p || !("setPanelView" in p)) return
    track("demo_action", { demo: shown?.id, action: `mannequin-${view}` })
    p.setPanelView(1, view)
    setBotView(view)
  }
  function pickHumanMode(mode: "video" | "figure") {
    if (humanMode === mode) return
    track("demo_action", { demo: shown?.id, action: `human-${mode}` })
    setHumanMode(mode)
  }
  // Keep the lockstep clock wired to whichever human <video> nodes are mounted.
  useEffect(() => {
    const p = player.current as unknown as TriptychPlayer | null
    if (!ready || !p || !("attachHumanVideo" in p) || !triptych?.humanVideo) return
    if (humanMode !== "video") {
      p.attachHumanVideo(null)
      return
    }
    const id = requestAnimationFrame(() => {
      p.attachHumanVideo([humanVideoSharp.current, humanVideoBlur.current].filter((v): v is HTMLVideoElement => !!v))
    })
    return () => cancelAnimationFrame(id)
  }, [ready, humanMode, triptych?.humanVideo, shown?.id])

  // "F" toggles full screen while focus is inside the stage or the pointer is
  // over it (clicking the canvas does not always move focus there).
  useEffect(() => { if (theaterLinked) fs.theater() }, [theaterLinked, fs])
  // Full screen: hide the floating controls after a few seconds without
  // pointer, key or touch activity; any activity brings them back.
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (!fs.expanded) { setIdle(false); return }
    let timer = 0
    const wake = () => { setIdle(false); clearTimeout(timer); timer = window.setTimeout(() => setIdle(true), 2800) }
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const
    for (const e of events) document.addEventListener(e, wake, { passive: true })
    wake()
    return () => { clearTimeout(timer); for (const e of events) document.removeEventListener(e, wake) }
  }, [fs.expanded])
  const hover = useRef(false)
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.key !== "f" && e.key !== "F") || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return
      const inside = !!t && !!stage.current?.contains(t)
      if (!inside && !hover.current && !fs.expanded) return
      e.preventDefault()
      fs.toggle()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [fs])

  // The canvas backing store follows its CSS box (the player resizes it every
  // frame); record both so tests and the UI can show the render resolution.
  const [res, setRes] = useState("")
  useEffect(() => {
    const box = viewport.current
    if (!box || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      // The player applies the new size on its next animation frame.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const c = box.querySelector("canvas")
        if (c) setRes(`${c.width}×${c.height} (${Math.round(c.clientWidth)}×${Math.round(c.clientHeight)} CSS px, dpr ${window.devicePixelRatio})`)
      }))
    })
    ro.observe(box)
    return () => ro.disconnect()
  }, [])

  return <>
    <nav className="demos-picker" aria-label="Choose a demo">
      <h1 className="demos-picker-title">Demos</h1>
      <div className="demos-picker-track" role="list">
        {demos.map((demo) => <button key={demo.id} type="button" role="listitem" className="demos-chip" aria-pressed={shown?.id === demo.id} onClick={() => choose(demo)}>
          <img src={demo.poster} alt="" loading="lazy" width="48" height="27" onError={(e) => { e.currentTarget.hidden = true }} />
          <span>{demo.title}</span>
        </button>)}
      </div>
    </nav>
    <div ref={stage} className="demo demos-stage" data-walk={shown?.walk ? "true" : undefined} data-video={shown?.video ? "true" : undefined} data-triptych={shown?.triptych ? "true" : undefined} data-record={recording ? "true" : undefined} data-expanded={fs.expanded ? fs.mode : undefined} data-idle={fs.expanded && idle ? "true" : undefined} data-resolution={res || undefined} onPointerEnter={() => { hover.current = true }} onPointerLeave={() => { hover.current = false }}>
      <div className="demo-viewport" ref={viewport} style={{ ["--aspect" as string]: String(aspect), ["--scene-bg" as string]: sceneBg ?? "#0b0d12" }}>
        <div className="demo-stage" style={{ aspectRatio: aspect }}>
          {shown && !shown.video && <img className="demo-poster" src={shown.poster} alt="" aria-hidden="true" style={{ opacity: ready ? 0 : 1 }} />}
          <canvas ref={canvas} aria-label={shown ? `${shown.title}, rendered live by Motion SDK` : "Motion SDK demo"} style={{ visibility: ready && !shown?.triptych ? "visible" : "hidden" }} />
          {shown?.triptych && triptych && <div ref={triptychBox} className="demo-triptych" style={{ visibility: ready ? "visible" : "hidden" }}>
            {triptych.panels.map((panel, i) => {
              const showVideo = panel.id === "human" && !!triptych.humanVideo && humanMode === "video"
              return <figure key={panel.id} className="demo-panel" data-panel={panel.id} data-human={panel.id === "human" ? humanMode : undefined}>
                <canvas ref={(el) => { panelCanvases.current[i] = el }} aria-label={`${panel.label}, rendered live by Motion SDK`} style={{ visibility: showVideo ? "hidden" : "visible" }} />
                {showVideo && <div className="demo-panel-human-video" aria-hidden="true">
                  <video ref={humanVideoBlur} className="demo-human-blur" src={triptych.humanVideo} muted playsInline preload="auto" tabIndex={-1} onLoadedMetadata={() => {
                    const p = player.current as unknown as TriptychPlayer | null
                    p?.attachHumanVideo([humanVideoSharp.current, humanVideoBlur.current].filter((v): v is HTMLVideoElement => !!v))
                  }} />
                  <video ref={humanVideoSharp} className="demo-human-sharp" src={triptych.humanVideo} muted playsInline preload="auto" tabIndex={-1} onLoadedMetadata={() => {
                    const p = player.current as unknown as TriptychPlayer | null
                    p?.attachHumanVideo([humanVideoSharp.current, humanVideoBlur.current].filter((v): v is HTMLVideoElement => !!v))
                  }} />
                </div>}
                {labelsOn && <figcaption className="demo-panel-label">{panel.label}{panel.views && <span className="demo-panel-view"> · {panel.views.find((v) => v.view === botView)?.label ?? botView}</span>}</figcaption>}
              </figure>
            })}
          </div>}
          {/* Outside the panel row: orbit listens there and would capture these clicks. */}
          {shown?.triptych && triptych && !recording && <div className="demo-panel-views demo-hud" role="group" aria-label="Panel passes" style={{ visibility: ready ? "visible" : "hidden" }}>
            {triptych.humanVideo && <>
              <button type="button" aria-pressed={humanMode === "video"} disabled={!ready} onClick={() => pickHumanMode("video")}>Video</button>
              <button type="button" aria-pressed={humanMode === "figure"} disabled={!ready} onClick={() => pickHumanMode("figure")}>3D figure</button>
              {triptych.panels[1]?.views && <span className="demo-panel-views-sep" aria-hidden="true" />}
            </>}
            {triptych.panels[1]?.views?.map((v) => <button key={v.view} type="button" aria-pressed={botView === v.view} disabled={!ready} onClick={() => pickBotView(v.view)}>{v.label}</button>)}
          </div>}
          {shown?.video && <video key={shown.id} ref={video} src={shown.video.src} poster={shown.video.poster} width={shown.video.width} height={shown.video.height} controls playsInline preload="metadata" aria-label={`${shown.title}, a film rendered by Motion SDK`} onPlay={() => track("demo_played", { demo: shown.id, from: "video" })} />}
          {!ready && loading && <div className="demo-placeholder demo-loading"><p>Loading the renderer…</p></div>}
        </div>
        {/* Stage header: floats in the corners, clear of the subject. */}
        <div className="demo-top demo-hud">
          <span className="demo-pill demo-title">{scenesCfg?.list[sceneAt]?.label ?? shown?.title ?? "Demo"}</span>
          <div className="demo-pill demo-top-actions">
            <a className="demo-link" href={shown?.href}>Docs</a>
            <a className="demo-link" href={shown ? `/demos?theater=1#${shown.id}` : "/demos"} target="_blank" rel="noreferrer" aria-label={shown ? `Open ${shown.title} expanded in a new tab` : "Open expanded in a new tab"}>New tab ↗</a>
            <button type="button" className="demo-expand" aria-pressed={fs.expanded} aria-label={fs.expanded ? "Exit full screen (Esc)" : "Full screen (F)"} title={fs.expanded ? "Exit full screen (Esc)" : "Full screen (F)"} onClick={() => { if (!fs.expanded) track("demo_fullscreen", { demo: shown?.id }); fs.toggle() }}>
              <ExpandIcon exit={fs.expanded} /><span className="demo-expand-label">{fs.expanded ? "Exit" : "Full screen"}</span>
            </button>
          </div>
        </div>
        {shown?.walk && touchUi && ready && <WalkPad onPress={(key, on) => walk.current?.press(key, on)} />}
      </div>
      <div className="demo-bar demo-hud">
        {shown?.video ? <><div className="demo-controls">{shown.source && <a className="button button-primary" href={shown.source} target="_blank" rel="noreferrer">Source on GitHub ↗</a>}</div><span className="muted demo-hint demo-views">Rendered natively by Motion SDK · too heavy for the live stage, so it plays as a film</span></>
        : <div className="demo-controls"><button type="button" className="button button-primary" disabled={!ready} onClick={toggle}>{playing ? "Pause" : "Play"}</button><button type="button" className="button" disabled={!ready} onClick={replay}>{shown?.scenes ? "Trigger / Replay" : "Replay"}</button>{shown?.music && <button type="button" className="button" aria-pressed={soundOn} disabled={!ready} onClick={() => { if (!soundOn) track("demo_sound", { demo: shown.id }); if (!soundOn && music.current) { music.current.currentTime = time; void music.current.play().catch(() => {}) } setSoundOn(!soundOn) }}>{soundOn ? "Sound on" : "Sound off"}</button>}<label><span className="demo-scrub-label">Scrub</span> <input aria-label="Scene time" type="range" min="0" max={duration} step="0.01" value={time} disabled={!ready} onChange={(e) => seek(Number(e.target.value))} /><output>{time.toFixed(2)}s</output></label></div>}
        {scenesCfg && <div className="demo-views demo-scene-tabs" role="tablist" aria-label="Inverted physics scenes">
          {scenesCfg.list.map((s, i) => <button key={s.id} type="button" role="tab" aria-selected={sceneAt === i} className="button" disabled={!ready} title={s.description} onClick={() => pickScene(i)}>{s.label}</button>)}
        </div>}
        {shown?.orbit && <div className="demo-views" role="group" aria-label="Camera">
          {shown.director && <button type="button" className="button" aria-pressed={directing} disabled={!ready} onClick={() => direct(shown)}>Director&apos;s cut</button>}
          {shown.views?.map((v) => <button key={v.label} type="button" className="button" disabled={!ready} onClick={() => { if (controls.current) controls.current.flyTo(v); else void attachControls(shown, shotView(sceneRef.current, player.current?.time ?? 0)).then(() => controls.current?.flyTo(v)) }}>{v.label}</button>)}
          {shown.scenes && <button type="button" className="button" disabled={!ready || !controls.current} onClick={() => { const v = shown.views?.[0] ?? shown.orbit; if (v && controls.current) controls.current.flyTo(v, 0.5) }}>Reset camera</button>}
        </div>}
        {shown?.triptych && <div className="demo-views" role="group" aria-label="Capture">
          <button type="button" className="button" aria-pressed={recording} aria-keyshortcuts="R" title="Record mode: only the three panels, full screen, 16:9 (R; L hides labels; Esc leaves)" disabled={!ready} onClick={toggleRecord}>{recording ? "Exit record mode" : "Record mode"}</button>
          <button type="button" className="button" aria-pressed={labelsOn} aria-keyshortcuts="L" disabled={!ready} onClick={() => setLabelsOn(!labelsOn)}>{labelsOn ? "Hide labels" : "Show labels"}</button>
        </div>}
        {actionCfg && <div className="demo-views" role="group" aria-label={shown?.scenes ? "View mode" : "Mood"}>
          {actionCfg.list.map((a, i) => <button key={a.label} type="button" className="button" aria-pressed={actionAt === i} aria-keyshortcuts={a.key} title={a.key ? `${a.label} (${a.key})` : a.label} disabled={!ready} onClick={() => pickAction(i)}>{a.label}</button>)}
        </div>}
        {shown?.walk && !touchUi && <div className="demo-views" role="group" aria-label="Walk">
          <button type="button" className="button" disabled={!ready} onPointerDown={() => walk.current?.push(-1)} onPointerUp={() => walk.current?.push(0)} onPointerLeave={() => walk.current?.push(0)} onPointerCancel={() => walk.current?.push(0)}>Back</button>
          <button type="button" className="button" disabled={!ready} onPointerDown={() => walk.current?.push(1)} onPointerUp={() => walk.current?.push(0)} onPointerLeave={() => walk.current?.push(0)} onPointerCancel={() => walk.current?.push(0)}>Walk</button>
          {walking && <button type="button" className="button" onClick={guided}>Guided walk</button>}
        </div>}
        {shown?.walk && touchUi && walking && <div className="demo-views" role="group" aria-label="Walk"><button type="button" className="button" onClick={guided}>Guided walk</button></div>}
        {shown?.hint && <span className="muted demo-hint demo-views">{shown.walk && touchUi ? "Drag to look · Pad to walk" : shown.hint}</span>}
        {shown?.walk && touchUi && <span className="muted demo-hint demo-views demo-rotate">Tip: turn your phone sideways for a bigger picture</span>}
        {shown?.gaze && <div className="demo-views" role="group" aria-label="Eyes">
          {tiltAvailable && <button type="button" className="button" aria-pressed={tiltOn} disabled={!ready} onClick={() => void toggleTilt()}>{tiltOn ? "Tilt on" : "Use phone tilt"}</button>}
          <span className="muted demo-hint">Move your mouse, or touch and drag on the picture: her eyes follow you</span>
        </div>}
      </div>
      {shown?.music && <audio ref={music} src={shown.music} preload="none" loop />}
      {shown?.film && filmData && <FilmStrip film={filmData} time={time} disabled={!ready} onSeek={jump} />}
      {shown?.orbit && <p className="px-5 pt-3 muted demo-hint demo-hint-line">Drag to orbit · scroll or pinch to zoom · right-drag or shift-drag to pan · double-click to reset · F for full screen</p>}
      <div className="px-5 pb-4 demo-status" role="status">{status}</div>
      {shown?.caption && <p className="px-5 pb-1 muted demo-caption">{shown.caption}</p>}
      {shown?.credit && <p className="px-5 pb-4 muted demo-credit">{shown.credit.author
        ? <>{shown.credit.label ?? "Based on"} <a href={shown.credit.href} target="_blank" rel="noopener noreferrer">{shown.credit.text}</a> by {shown.credit.author.name} (<a href={shown.credit.author.href} target="_blank" rel="noopener noreferrer">{shown.credit.author.handle}</a>), <a href={shown.credit.licenseHref} target="_blank" rel="noopener noreferrer">{shown.credit.license}</a> licensed.{shown.credit.note ? ` ${shown.credit.note}` : ""}</>
        : <>{shown.credit.label ?? "Model"}: <a href={shown.credit.href}>{shown.credit.text}</a>, <a href={shown.credit.licenseHref}>{shown.credit.license}</a>. {shown.credit.note ?? "Converted for the web (Draco decoded, quantized); lighting and scene by Motion SDK."}</>}</p>}
      {shown?.facts && <dl className="demo-facts" aria-label="How it was made">{shown.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{factText(value)}</dd></div>)}</dl>}
      {shown?.source && <p className="px-5 pb-4 demo-source-link">Source code: <a href={shown.source}>{shown.source.replace(/^https:\/\//, "")}</a></p>}
      {!shown?.video && <details className="demos-source"><summary>Scene source</summary><CodeEditor code={source} html={highlighted} title={`${shown?.id ?? "scene"}.ts`} lang="ts" copyLabel="Copy" ariaLabel="Scene source" bordered={false} /></details>}
    </div>
    {categories.map((category) => <section key={category} className="demos-group">
      <h2>{category}</h2>
      <div className="gallery demos-grid">{demos.filter((d) => d.category === category).map((demo) => <button key={demo.id} type="button" className="demos-card" aria-pressed={shown?.id === demo.id} onClick={() => choose(demo)}>
        <span className="demos-poster"><img src={demo.poster} alt="" loading="lazy" onError={(e) => { e.currentTarget.hidden = true }} /><span className="demos-play" aria-hidden="true">▶</span></span>
        <span className="demos-title">{demo.title}</span>
        <span className="demos-desc">{demo.description}</span>
      </button>)}</div>
    </section>)}
  </>
}
