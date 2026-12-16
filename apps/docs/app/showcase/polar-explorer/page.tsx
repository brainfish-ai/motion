"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { FurPlayer } from "@motion-sdk/core/fur"
import type { OrbitControls } from "@motion-sdk/core/controls"
import {
  AUTO_SEQUENCE,
  AUTO_SEQUENCE_DURATION,
  buildPolarExplorerScene,
  patchesForClip,
  patchesForPass,
  SHOTS,
  type ClipName,
  type RenderPass,
} from "@/lib/polar-explorer-scene"

interface PolarDebugHandle {
  setPass: (pass: RenderPass) => void
  setClip: (clip: ClipName) => void
  setShot: (shotId: string) => void
  setCamera: (pos: [number, number, number], target: [number, number, number], fov?: number) => void
  setAuto: (on: boolean, startTime?: number) => void
  setTime: (t: number) => void
  setPlaying: (playing: boolean) => void
  setSnow: (on: boolean) => void
  getState: () => {
    ready: boolean
    backend: string
    adapter: string
    pass: RenderPass
    clip: ClipName
    fps: number
    frameMs: number
    cpuMs: number
    modelsLoaded: number
    texturesLoaded: number
    time: number
    error: string | null
  }
}

declare global {
  interface Window {
    __polar?: PolarDebugHandle
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c * c * (3 - 2 * c)
}

function lerpVec3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

export default function PolarExplorerShowcasePage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const playerRef = useRef<FurPlayer | null>(null)
  const orbitRef = useRef<OrbitControls | null>(null)

  const [pass, setPassState] = useState<RenderPass>("lit")
  const [clip, setClipState] = useState<ClipName>("blizzard_idle")
  const [activeShot, setActiveShot] = useState<string>("front")
  const [snow, setSnowState] = useState<boolean>(true)
  const [playing, setPlayingState] = useState<boolean>(true)
  const [autoMode, setAutoMode] = useState<boolean>(false)
  const [caption, setCaption] = useState<string>("LIT · Blizzard Idle (215K tris)")
  const [hudVisible, setHudVisible] = useState<boolean>(true)
  const [status, setStatus] = useState<{
    ready: boolean
    backend: string
    adapter: string
    fps: number
    frameMs: number
    error: string | null
  }>({
    ready: false,
    backend: "initializing",
    adapter: "",
    fps: 0,
    frameMs: 0,
    error: null,
  })

  const passRef = useRef<RenderPass>("lit")
  const clipRef = useRef<ClipName>("blizzard_idle")
  const snowRef = useRef<boolean>(true)
  const autoRef = useRef<boolean>(false)
  const autoClockRef = useRef<number>(0)
  const errorRef = useRef<string | null>(null)

  const applyPass = useCallback((next: RenderPass) => {
    if (passRef.current === next) return
    passRef.current = next
    setPassState(next)
    playerRef.current?.patch(patchesForPass(next, snowRef.current))
  }, [])

  const applyClip = useCallback((next: ClipName) => {
    if (clipRef.current === next) return
    clipRef.current = next
    setClipState(next)
    playerRef.current?.patch(patchesForClip(next))
  }, [])

  const applySnow = useCallback((next: boolean) => {
    snowRef.current = next
    setSnowState(next)
    playerRef.current?.patch([
      { op: "add", path: "/nodes/blizzard_snow/visible", value: next && passRef.current === "lit" },
    ])
  }, [])

  const applyShot = useCallback((shotId: string) => {
    const shot = SHOTS[shotId] ?? SHOTS.front
    autoRef.current = false
    setAutoMode(false)
    setActiveShot(shot.id)
    if (orbitRef.current) {
      orbitRef.current.enabled = true
      orbitRef.current.flyTo({ position: shot.position, target: shot.target, fov: shot.fov }, 0.45)
    } else {
      playerRef.current?.setCamera(shot.position, shot.target, shot.fov)
    }
  }, [])

  const toggleAuto = useCallback((on?: boolean, startTime = 0) => {
    const next = on ?? !autoRef.current
    autoRef.current = next
    autoClockRef.current = startTime
    setAutoMode(next)
    if (orbitRef.current) orbitRef.current.enabled = !next
    if (next) {
      setActiveShot("auto")
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const initialPass = (params.get("pass") as RenderPass | null) ?? "lit"
    const initialClip = (params.get("clip") as ClipName | null) ?? "blizzard_idle"
    const initialShot = params.get("shot") ?? "front"
    const initialHud = params.get("hud") !== "0"
    const initialSnow = params.get("snow") !== "0"
    const initialAuto = params.get("auto") === "1"
    const initialBackend = (params.get("backend") as "auto" | "webgpu" | "webgl2" | null) ?? "auto"
    const initialTime = params.get("t") ? Number(params.get("t")) : null

    passRef.current = initialPass
    clipRef.current = initialClip
    snowRef.current = initialSnow
    autoRef.current = initialAuto
    setPassState(initialPass)
    setClipState(initialClip)
    setSnowState(initialSnow)
    setHudVisible(initialHud)
    setAutoMode(initialAuto)
    setActiveShot(initialAuto ? "auto" : initialShot)

    let cancelled = false
    let cleanupOrbit: (() => void) | null = null
    let statsTimer: number | null = null

    async function boot() {
      const canvas = canvasRef.current
      if (!canvas) return
      try {
        const [{ createFurPlayer }, { orbitControls }] = await Promise.all([
          import("@motion-sdk/core/fur"),
          import("@motion-sdk/core/controls"),
        ])
        if (cancelled) return

        const scene = buildPolarExplorerScene("lit", initialClip, true)
        const shot = SHOTS[initialShot] ?? SHOTS.front
        scene.camera = {
          position: shot.position,
          target: shot.target,
          fov: shot.fov,
          near: 0.04,
          far: 50,
        }

        const player = await createFurPlayer(canvas, scene, {
          backend: initialBackend,
          maxPixelRatio: initialHud ? 2 : 1,
          autoplay: initialTime === null,
          onFrame: (dt, p) => {
            if (!autoRef.current) return
            autoClockRef.current = (autoClockRef.current + dt) % AUTO_SEQUENCE_DURATION
            const t = autoClockRef.current
            const beat =
              AUTO_SEQUENCE.find((b) => t >= b.start && t < b.end) ??
              AUTO_SEQUENCE[AUTO_SEQUENCE.length - 1]
            const frac = easeInOut((t - beat.start) / Math.max(0.001, beat.end - beat.start))
            const pos = lerpVec3(beat.from.position, beat.to.position, frac)
            const tgt = lerpVec3(beat.from.target, beat.to.target, frac)
            const fov = lerp(beat.from.fov, beat.to.fov, frac)
            p.setCamera(pos, tgt, fov)
            if (passRef.current !== beat.pass) {
              passRef.current = beat.pass
              setPassState(beat.pass)
              p.patch(patchesForPass(beat.pass, snowRef.current))
            }
            if (clipRef.current !== beat.clip) {
              clipRef.current = beat.clip
              setClipState(beat.clip)
              p.patch(patchesForClip(beat.clip))
            }
            setCaption(beat.caption)
          },
          onError: (msg) => {
            errorRef.current = msg
            setStatus((s) => ({ ...s, error: msg }))
          },
        })
        if (cancelled) {
          player.destroy()
          return
        }

        playerRef.current = player
        if (initialPass !== "lit" || !initialSnow) {
          player.patch(patchesForPass(initialPass, initialSnow))
        }
        if (initialTime !== null) {
          player.pause()
          player.seek(initialTime)
          setPlayingState(false)
        }

        const controls = orbitControls(player, player.canvas, {
          position: shot.position,
          target: shot.target,
          fov: shot.fov,
          minDistance: 0.65,
          maxDistance: 5.5,
          maxPolar: 89,
          damping: 0.09,
        })
        controls.enabled = !initialAuto
        orbitRef.current = controls
        cleanupOrbit = () => controls.dispose()

        const onPointerDown = () => {
          if (autoRef.current) {
            autoRef.current = false
            setAutoMode(false)
            controls.enabled = true
          }
        }
        player.canvas.addEventListener("pointerdown", onPointerDown, { passive: true })

        window.__polar = {
          setPass: (p) => applyPass(p),
          setClip: (c) => applyClip(c),
          setShot: (id) => {
            const s = SHOTS[id] ?? SHOTS.front
            autoRef.current = false
            setAutoMode(false)
            setActiveShot(s.id)
            controls.enabled = true
            controls.flyTo({ position: s.position, target: s.target, fov: s.fov }, 0)
            player.setCamera(s.position, s.target, s.fov)
          },
          setCamera: (pos, tgt, fov = 38) => {
            autoRef.current = false
            setAutoMode(false)
            controls.enabled = false
            controls.flyTo({ position: pos, target: tgt, fov }, 0)
            player.setCamera(pos, tgt, fov)
          },
          setAuto: (on, startTime = 0) => toggleAuto(on, startTime),
          setTime: (t) => player.seek(t),
          setPlaying: (on) => {
            setPlayingState(on)
            if (on) player.play()
            else player.pause()
          },
          setSnow: (on) => applySnow(on),
          getState: () => ({
            ready: player.modelsLoaded >= 1 && player.texturesLoaded >= 7,
            backend: player.backend,
            adapter: player.adapter(),
            pass: passRef.current,
            clip: clipRef.current,
            fps: Math.round(player.stats.fps),
            frameMs: Number(player.stats.frameMs.toFixed(2)),
            cpuMs: Number(player.stats.cpuMs.toFixed(2)),
            modelsLoaded: player.modelsLoaded,
            texturesLoaded: player.texturesLoaded,
            time: Number(player.time.toFixed(3)),
            error: errorRef.current,
          }),
        }

        statsTimer = window.setInterval(() => {
          const ready = player.modelsLoaded >= 1 && player.texturesLoaded >= 7
          setStatus({
            ready,
            backend: player.backend,
            adapter: player.adapter(),
            fps: Math.round(player.stats.fps),
            frameMs: Number(player.stats.frameMs.toFixed(1)),
            error: errorRef.current,
          })
        }, 250)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        errorRef.current = msg
        setStatus((s) => ({ ...s, error: msg }))
      }
    }

    void boot()

    return () => {
      cancelled = true
      if (statsTimer !== null) window.clearInterval(statsTimer)
      cleanupOrbit?.()
      playerRef.current?.destroy()
      playerRef.current = null
      delete window.__polar
    }
  }, [applyClip, applyPass, applyShot, applySnow, toggleAuto])

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background: "#141b24",
        color: "#eef3f8",
        fontFamily: "var(--font-geist-sans, system-ui, sans-serif)",
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          cursor: "grab",
        }}
      />

      {hudVisible && (
        <>
          {/* Top-left title & telemetry */}
          <div
            style={{
              position: "absolute",
              top: 20,
              left: 24,
              display: "flex",
              flexDirection: "column",
              gap: 6,
              pointerEvents: "none",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "#8cc8ff",
                }}
              >
                Motion SDK
              </span>
              <span
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(18, 28, 40, 0.78)",
                  border: "1px solid rgba(140, 200, 255, 0.28)",
                  color: "#cde3f8",
                }}
              >
                214,798 tris · 2.53 MB GLB · 27 bones
              </span>
            </div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, letterSpacing: "-0.01em" }}>
              Polar Explorer
            </h1>
            <div style={{ fontSize: 11, color: "rgba(196, 218, 240, 0.72)", pointerEvents: "auto" }}>
              Assets:{" "}
              <a
                href="https://huggingface.co/Tongyi-MAI/Z-Image-Turbo"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "#9fd0ff", textDecoration: "underline" }}
              >
                Z-Image-Turbo (Apache-2.0)
              </a>{" "}
              ·{" "}
              <a
                href="https://huggingface.co/microsoft/TRELLIS.2-4B"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "#9fd0ff", textDecoration: "underline" }}
              >
                TRELLIS.2 (MIT)
              </a>{" "}
              · Blender 5.0 · meshoptimizer (MIT)
            </div>
            <div style={{ fontSize: 12, color: "rgba(218, 232, 248, 0.76)" }}>
              {status.ready
                ? `${status.backend.toUpperCase()} · ${status.fps} fps (${status.frameMs} ms) · Baked PBR + Shell/Fin Wind Fur`
                : `Loading meshopt GLB & PBR maps (${status.backend})...`}
            </div>
            {status.error && (
              <div style={{ fontSize: 12, color: "#ff8c8c", maxWidth: 420 }}>
                {status.error}
              </div>
            )}
          </div>

          {/* Top-right pass badge */}
          <div
            style={{
              position: "absolute",
              top: 20,
              right: 24,
              display: "flex",
              gap: 6,
              padding: 4,
              borderRadius: 12,
              background: "rgba(14, 21, 30, 0.78)",
              backdropFilter: "blur(10px)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
            }}
          >
            {(["lit", "clay", "wireframe"] as RenderPass[]).map((m) => (
              <button
                key={m}
                onClick={() => {
                  autoRef.current = false
                  setAutoMode(false)
                  applyPass(m)
                }}
                style={{
                  padding: "7px 14px",
                  borderRadius: 8,
                  border: "none",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  background: pass === m ? "#3a8ee6" : "transparent",
                  color: pass === m ? "#ffffff" : "rgba(220, 234, 248, 0.78)",
                }}
              >
                {m}
              </button>
            ))}
          </div>

          {/* Bottom floating bar: camera angles + animation + auto-sequence */}
          <div
            style={{
              position: "absolute",
              bottom: 20,
              left: "50%",
              transform: "translateX(-50%)",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: "8px 12px",
              borderRadius: 14,
              background: "rgba(14, 21, 30, 0.80)",
              backdropFilter: "blur(12px)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              maxWidth: "94vw",
            }}
          >
            <button
              onClick={() => toggleAuto()}
              style={{
                padding: "6px 12px",
                borderRadius: 8,
                border: "1px solid rgba(140, 200, 255, 0.35)",
                cursor: "pointer",
                fontSize: 12,
                fontWeight: 600,
                background: autoMode ? "#2d7dd2" : "rgba(58, 142, 230, 0.14)",
                color: "#eaf4ff",
              }}
            >
              {autoMode ? "Stop Auto 20s" : "Auto-Sequence 20s"}
            </button>

            <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.14)" }} />

            {Object.values(SHOTS).map((s) => (
              <button
                key={s.id}
                onClick={() => applyShot(s.id)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "none",
                  cursor: "pointer",
                  fontSize: 12,
                  background: !autoMode && activeShot === s.id ? "rgba(255,255,255,0.18)" : "transparent",
                  color: !autoMode && activeShot === s.id ? "#ffffff" : "rgba(218, 232, 248, 0.78)",
                }}
              >
                {s.label}
              </button>
            ))}

            <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.14)" }} />

            {(
              [
                ["blizzard_idle", "Blizzard Idle"],
                ["wind_walk", "Wind Walk"],
              ] as [ClipName, string][]
            ).map(([c, label]) => (
              <button
                key={c}
                onClick={() => applyClip(c)}
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "none",
                  cursor: "pointer",
                  fontSize: 12,
                  background: clip === c ? "rgba(140, 200, 255, 0.24)" : "transparent",
                  color: clip === c ? "#ffffff" : "rgba(218, 232, 248, 0.78)",
                }}
              >
                {label}
              </button>
            ))}

            <button
              onClick={() => {
                const next = !playing
                setPlayingState(next)
                if (next) playerRef.current?.play()
                else playerRef.current?.pause()
              }}
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                border: "none",
                cursor: "pointer",
                fontSize: 12,
                background: "rgba(255,255,255,0.08)",
                color: "#eaf4ff",
              }}
            >
              {playing ? "Pause" : "Play"}
            </button>

            <button
              onClick={() => applySnow(!snow)}
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                border: "none",
                cursor: "pointer",
                fontSize: 12,
                background: snow ? "rgba(255,255,255,0.14)" : "transparent",
                color: snow ? "#ffffff" : "rgba(218, 232, 248, 0.55)",
              }}
            >
              Snow
            </button>
          </div>

          {autoMode && (
            <div
              style={{
                position: "absolute",
                bottom: 76,
                left: "50%",
                transform: "translateX(-50%)",
                padding: "5px 14px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
                letterSpacing: "0.04em",
                background: "rgba(14, 21, 30, 0.74)",
                border: "1px solid rgba(140, 200, 255, 0.26)",
                color: "#dceeff",
                pointerEvents: "none",
              }}
            >
              {caption}
            </div>
          )}
        </>
      )}
    </div>
  )
}
