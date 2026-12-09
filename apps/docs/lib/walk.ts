// First-person walk for the /demos stage: drag (mouse or finger) to look,
// arrow keys or WASD to walk. The walk is held to a route: a list of stages,
// each a straight stretch (`origin` + `axis` * s, 0 <= s <= length) with a
// little room either side, so the viewer can't leave the passage. Walking
// past a stage's end cuts to the next one through black (and back again).
// Examples export the config as `walk`; scripts/prepare.mjs writes it to
// public/demos/<id>.walk.json.
import type { Player } from "@motion-sdk/core"

type Vec3 = [number, number, number]

export interface WalkStage {
  /** Eye position at the start of the stretch. */
  origin: Vec3
  /** Unit direction of the stretch (it may slope). */
  axis: Vec3
  /** Metres you can walk along it. */
  length: number
  /** Metres of room either side of the axis. */
  side: number
  /** Scene seconds the scripted walk spends here: taking over mid-stretch starts from the same place. */
  time: [number, number]
  label?: string
  /** Passage height in metres (optional, for eye height clamping). */
  height?: number
}

export interface WalkConfig {
  stages: WalkStage[]
  /** Node that carries the torch: placed at the eye, turned with the view. */
  hand: string
  /** Child of `hand` (a black card) flashed for a cut between stages; others in `hide` are shrunk away. */
  veil?: string
  hide?: string[]
  fov: number
  /** Walking speed, metres a second (default 1.2). */
  speed?: number
  /** How far you can turn from the stretch's direction, degrees (default 40 and 25). */
  yaw?: number
  pitch?: number
}

export interface WalkControls {
  dispose(): void
  /** Step along the route (for on-screen buttons): +1 forward, -1 back, 0 stop. */
  push(dir: -1 | 0 | 1): void
  /** On-screen arrow pad: press or release an arrow key's movement (same rules as the keyboard). */
  press(key: PadKey, down: boolean): void
  /** Let go of every pad and button press (the pad unmounts, the page loses focus). */
  releaseAll(): void
  stage(): number
}

export type PadKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"

const OVERRIDE_LEN = 10
const D = Math.PI / 180
const norm = (v: Vec3): Vec3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l] }

/** Hands the camera to the reader. `onTake` fires on the first drag or key so the stage can show it is in walk mode. */
export function walkControls(player: Player, canvas: HTMLCanvasElement, config: WalkConfig, startTime: () => number, onTake: () => void): WalkControls {
  const speed = config.speed ?? 1.2
  const maxYaw = config.yaw ?? 40
  const maxPitch = config.pitch ?? 25
  const hand = player.nodeIndex(config.hand)
  const veil = config.veil ? player.nodeIndex(config.veil) : -1
  const hidden = (config.hide ?? []).map((id) => player.nodeIndex(id)).filter((i) => i >= 0)
  const records = new Float32Array((2 + hidden.length) * OVERRIDE_LEN)

  let at = 0, s = 0
  let side = 0, yaw = 0, pitch = 0, walked = 0, veilUntil = 0
  let fwd = 0, strafe = 0, button: -1 | 0 | 1 = 0
  let taken = false
  const keys = new Set<string>()
  // Pad presses are kept apart from the keyboard's so a key release can't cancel a held pad button.
  const padKeys = new Set<string>()
  const held = (k: string, alt?: string) => keys.has(k) || padKeys.has(k) || (alt !== undefined && keys.has(alt))
  // Start from where the scripted walk is when the reader takes over.
  const take = () => {
    if (taken) return
    taken = true
    const t = startTime()
    at = Math.max(0, config.stages.findIndex((x) => t >= x.time[0] && t < x.time[1]))
    const st = config.stages[at]
    s = Math.min(st.length, Math.max(0, ((t - st.time[0]) / (st.time[1] - st.time[0])) * st.length))
    pitch = 0 // Reset pitch to level (0° relative to passage slope) when taking control
    onTake()
  }

  const onKey = (e: KeyboardEvent, down: boolean) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d"].includes(k)) return
    // Only when the stage is on screen, so the arrows still scroll the page elsewhere.
    const r = canvas.getBoundingClientRect()
    if (r.bottom < 0 || r.top > innerHeight) return
    e.preventDefault()
    if (down) { keys.add(k); take() } else keys.delete(k)
  }
  const keyDown = (e: KeyboardEvent) => onKey(e, true)
  const keyUp = (e: KeyboardEvent) => onKey(e, false)

  let drag: { id: number; x: number; y: number } | null = null
  const down = (e: PointerEvent) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); take() }
  const move = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return
    const k = 70 / Math.max(200, canvas.clientWidth) // degrees per pixel: a full drag across is about 70 degrees
    yaw = Math.max(-maxYaw, Math.min(maxYaw, yaw - (e.clientX - drag.x) * k * 1.4))
    pitch = Math.max(-maxPitch, Math.min(maxPitch, pitch - (e.clientY - drag.y) * k * 1.4))
    drag.x = e.clientX; drag.y = e.clientY
  }
  const up = (e: PointerEvent) => { if (drag?.id === e.pointerId) drag = null }
  canvas.addEventListener("pointerdown", down)
  canvas.addEventListener("pointermove", move)
  canvas.addEventListener("pointerup", up)
  canvas.addEventListener("pointercancel", up)
  document.addEventListener("keydown", keyDown)
  document.addEventListener("keyup", keyUp)
  const touchAction = canvas.style.touchAction
  canvas.style.touchAction = "none"

  let raf = 0
  let prev = performance.now()
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.2, (now - prev) / 1000) // generous cap: slow software-GL frames still walk at the right speed
    prev = now
    if (!taken) return
    fwd = (held("ArrowUp", "w") ? 1 : 0) - (held("ArrowDown", "s") ? 1 : 0) + button
    strafe = (keys.has("d") ? 1 : 0) - (keys.has("a") ? 1 : 0)
    // Left and right arrows turn; A and D step sideways.
    const turn = (held("ArrowLeft") ? 1 : 0) - (held("ArrowRight") ? 1 : 0)
    yaw = Math.max(-maxYaw, Math.min(maxYaw, yaw + turn * 50 * dt))
    const st = config.stages[at]
    s += Math.sign(fwd) * speed * dt
    side = Math.max(-st.side, Math.min(st.side, side + strafe * speed * 0.6 * dt))
    if (fwd) walked += speed * dt
    if (s > st.length && at < config.stages.length - 1) { at++; s = 0; side = 0; yaw = 0; pitch = 0; veilUntil = now + 260 }
    else if (s < 0 && at > 0) { at--; s = config.stages[at].length; side = 0; yaw = 0; pitch = 0; veilUntil = now + 260 }
    const cur = config.stages[at]
    s = Math.max(0, Math.min(cur.length, s))
    const ax = norm(cur.axis)
    const right = norm([-ax[2], 0, ax[0]])
    // A little head bob while walking.
    const bob = fwd ? 0.018 * Math.sin(walked * 5.6) : 0
    // Eye height: clamp to passage height - 0.3m to avoid ceiling, default to 1.0m for safety
    const maxEyeHeight = cur.height ? cur.height - 0.3 : 1.0
    const eyeHeight = Math.min(1.0, maxEyeHeight)
    const eye: Vec3 = [0, 1, 2].map((i) => cur.origin[i] + ax[i] * s + right[i] * side + (i === 1 ? bob + eyeHeight : 0)) as Vec3
    // View direction: the stretch's direction turned by yaw (about up) and pitch.
    const baseYaw = Math.atan2(-ax[0], -ax[2]) / D
    const basePitch = Math.asin(Math.max(-1, Math.min(1, ax[1]))) / D
    const yw = (baseYaw + yaw) * D, pt = Math.max(-80, Math.min(80, basePitch + pitch)) * D
    const dir: Vec3 = [-Math.sin(yw) * Math.cos(pt), Math.sin(pt), -Math.cos(yw) * Math.cos(pt)]
    player.setCamera(eye, [eye[0] + dir[0], eye[1] + dir[1], eye[2] + dir[2]], config.fov)
    // The torch rides with the eye, held a little lower when looking up or down.
    const handPitch = Math.max(-28, Math.min(28, pt / D))
    let n = 0
    const put = (node: number, p: Vec3, r: Vec3, sc: number) => { records.set([node, ...p, ...r, sc, sc, sc], n * OVERRIDE_LEN); n++ }
    if (hand >= 0) put(hand, eye, [handPitch, yw / D, 0], 1)
    if (veil >= 0) put(veil, [0, 0, -0.06], [0, 0, 0], now < veilUntil ? 1 : 0.001)
    for (const h of hidden) put(h, [0, 0, 0], [0, 0, 0], 0)
    player.setTransforms(records, n)
  }
  raf = requestAnimationFrame(frame)

  return {
    push(dir) { button = dir; if (dir) take() },
    press(key, down) { if (down) { padKeys.add(key); take() } else padKeys.delete(key) },
    releaseAll() { padKeys.clear(); button = 0 },
    stage: () => at,
    dispose() {
      cancelAnimationFrame(raf)
      canvas.removeEventListener("pointerdown", down)
      canvas.removeEventListener("pointermove", move)
      canvas.removeEventListener("pointerup", up)
      canvas.removeEventListener("pointercancel", up)
      document.removeEventListener("keydown", keyDown)
      document.removeEventListener("keyup", keyUp)
      canvas.style.touchAction = touchAction
      // Clear the overrides and give the camera back to the scene.
      const clear = new Float32Array((2 + hidden.length) * OVERRIDE_LEN)
      let n = 0
      for (const node of [hand, veil, ...hidden]) if (node >= 0) { clear.set([node, NaN, 0, 0, 0, 0, 0, 1, 1, 1], n * OVERRIDE_LEN); n++ }
      if (n) player.setTransforms(clear, n)
      player.setCamera(null)
    },
  }
}
