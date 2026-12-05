// Client helpers shared by the /demos stage and the live examples on docs
// pages: an empty that follows the pointer, shape key weights eased over
// time, and "actions" (buttons that patch the scene and ease shape keys).
// Each example's TypeScript module exports the config; scripts/prepare.mjs
// writes it next to the scene JSON.
import type { Player } from "@motion-sdk/core"

type Vec2 = [number, number]

/** Empties that follow the pointer across the canvas, in a plane `z` in front of the subject. */
export interface PointerConfig {
  targets: { node: string; x: Vec2; y: Vec2; z: number }[]
  /** Seconds to catch up with the pointer (default 0.18). */
  smoothing?: number
  /** With no pointer for this long (seconds), the targets wander on their own (default 2.5; 0 never). */
  idleAfter?: number
}

/** Shape key weights by node, then target name. */
export type MorphSet = Record<string, Record<string, number>>

export interface Action { label: string; key?: string; patch?: unknown[]; morph?: MorphSet }
export interface ActionsConfig {
  list: Action[]
  /** Seconds the shape keys take to ease into an action's weights (default 0.35). */
  ease?: number
  /** Until the reader picks one, step through the actions every this many seconds (0 or unset: start with the first). */
  attract?: number
}

/** A control under a live example. */
export type LiveControl =
  | { kind: "morph"; label: string; node: string; target: string; min?: number; max?: number; value?: number }
  | { kind: "range"; label: string; path: string; min: number; max: number; step?: number; value: number; unit?: string }

export interface LiveConfig {
  controls?: LiveControl[]
  actions?: ActionsConfig
  pointer?: PointerConfig
  /** Drag to orbit (`@motion-sdk/core/controls` options). */
  orbit?: { position: [number, number, number]; target: [number, number, number]; fov?: number; minDistance?: number; maxDistance?: number; maxPolar?: number }
  /** One line under the stage: what to try. */
  hint?: string
}

const OVERRIDE_LEN = 10

/** Move `config.targets` with the pointer (mouse anywhere over the page, or a finger on the canvas). */
export function pointerFollow(player: Player, canvas: HTMLCanvasElement, config: PointerConfig): () => void {
  const targets = config.targets.map((t) => ({ ...t, index: player.nodeIndex(t.node) })).filter((t) => t.index >= 0)
  const records = new Float32Array(targets.length * OVERRIDE_LEN)
  const lag = Math.max(0.02, config.smoothing ?? 0.18)
  const idleAfter = config.idleAfter ?? 2.5
  let tx = 0, ty = 0, x = 0, y = 0
  let last = -Infinity
  let raf = 0
  let prev = performance.now()
  let wander = 0
  const aim = (cx: number, cy: number) => {
    const r = canvas.getBoundingClientRect()
    if (!r.width || !r.height) return
    tx = Math.max(-1, Math.min(1, ((cx - r.left) / r.width) * 2 - 1))
    ty = Math.max(-1, Math.min(1, 1 - ((cy - r.top) / r.height) * 2))
    last = performance.now()
  }
  const onMove = (e: PointerEvent) => { if (e.pointerType === "mouse") aim(e.clientX, e.clientY) }
  const onTouch = (e: PointerEvent) => { if (e.pointerType !== "mouse") aim(e.clientX, e.clientY) }
  const onLeave = () => { last = -Infinity }
  window.addEventListener("pointermove", onMove, { passive: true })
  canvas.addEventListener("pointerdown", onTouch, { passive: true })
  canvas.addEventListener("pointermove", onTouch, { passive: true })
  document.documentElement.addEventListener("pointerleave", onLeave)
  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - prev) / 1000)
    prev = now
    let gx = tx, gy = ty
    if (idleAfter > 0 && now - last > idleAfter * 1000) {
      // Look around on its own: a slow, deterministic figure of eight.
      wander += dt
      gx = Math.sin(wander * 0.55) * 0.7
      gy = Math.sin(wander * 0.9 + 0.6) * 0.35 + 0.1
    }
    const k = 1 - Math.exp(-dt / lag)
    x += (gx - x) * k
    y += (gy - y) * k
    targets.forEach((t, i) => {
      const px = t.x[0] + (t.x[1] - t.x[0]) * (x + 1) / 2
      const py = t.y[0] + (t.y[1] - t.y[0]) * (y + 1) / 2
      records.set([t.index, px, py, t.z, 0, 0, 0, 1, 1, 1], i * OVERRIDE_LEN)
    })
    if (targets.length) player.setTransforms(records, targets.length)
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(raf)
    window.removeEventListener("pointermove", onMove)
    canvas.removeEventListener("pointerdown", onTouch)
    canvas.removeEventListener("pointermove", onTouch)
    document.documentElement.removeEventListener("pointerleave", onLeave)
  }
}

/** Ease shape key weights (through `player.setMorphWeights`) from where they are to new values. */
export function morphTweener(player: Player) {
  const now: MorphSet = {}
  let raf = 0
  const to = (target: MorphSet, seconds = 0.35) => {
    cancelAnimationFrame(raf)
    const from: MorphSet = {}
    for (const [node, w] of Object.entries(target)) {
      from[node] = {}
      for (const name of Object.keys(w)) from[node][name] = now[node]?.[name] ?? 0
    }
    const start = performance.now()
    const step = (t: number) => {
      const u = seconds > 0 ? Math.min(1, (t - start) / (seconds * 1000)) : 1
      const k = u * u * (3 - 2 * u)
      for (const [node, w] of Object.entries(target)) {
        const out: Record<string, number> = {}
        for (const [name, v] of Object.entries(w)) out[name] = from[node][name] + (v - from[node][name]) * k
        now[node] = { ...now[node], ...out }
        player.setMorphWeights(node, out)
      }
      if (u < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }
  return { to, dispose: () => cancelAnimationFrame(raf) }
}

/** Play an action: its patch, then its shape keys eased in. */
export function runAction(player: Player, tween: ReturnType<typeof morphTweener>, action: Action, ease = 0.35) {
  if (action.patch?.length) player.patch(action.patch as never)
  if (action.morph) tween.to(action.morph, ease)
}
