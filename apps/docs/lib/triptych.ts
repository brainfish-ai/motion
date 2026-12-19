// Three ControlNet players side by side (human dancer, mannequin, OpenPose)
// in frame-exact lockstep. The players never advance their own clocks: each
// one seeks to the shared clock in `onFrame`, right before it renders, and
// the clock reads `document.timeline.currentTime`, which is the same for every
// animation-frame callback of a browser frame. Same `t`, same scene timeline
// and BVH clip, same camera: the same pose in all three panels.
//
// Optionally a photorealistic human <video> is driven by the same clock
// (paused + currentTime seek), so Play / Pause / Scrub / Replay / loop stay
// frame-locked with the WebGL panels. Default demos show that clip in the
// left panel; the dressed 3D figure remains available behind a toggle.
//
// All three engines share one instance of the opt-in webgpu-controlnet /
// webgl-controlnet wasm (wasm-bindgen initialises a module once), so the
// default @motion-sdk/core bundles never load and never grow.
import type { ControlNetPlayer, ControlNetView } from "@motion-sdk/core/controlnet"
import type { TriptychPanel } from "./indian-dance-scene"

type Vec3 = [number, number, number]

class LockstepClock {
  private t0 = 0
  private anchor = 0
  playing = false
  private now(): number {
    const t = typeof document !== "undefined" ? document.timeline?.currentTime : null
    return t == null ? performance.now() : Number(t)
  }
  time(): number {
    return this.playing ? this.t0 + (this.now() - this.anchor) / 1000 : this.t0
  }
  play() {
    if (this.playing) return
    this.anchor = this.now()
    this.playing = true
  }
  pause() {
    this.t0 = this.time()
    this.playing = false
  }
  seek(t: number) {
    this.t0 = Math.max(0, t)
    this.anchor = this.now()
  }
}

export interface TriptychOptions {
  backend?: "webgpu" | "webgl2"
  maxPixelRatio?: number
  onError?: (message: string) => void
  /** Scene timeline duration used to wrap the human video (default 8.0). */
  duration?: number
}

/** The `Player` subset the demo stage drives, fanned out to three panels. */
export class TriptychPlayer {
  private readonly clock = new LockstepClock()
  private wantPlay = false
  private loaded = false
  private humanVideos: HTMLVideoElement[] = []
  private duration: number
  /** Scene time each panel rendered last, for checking the lockstep. */
  readonly rendered: number[]

  private constructor(readonly players: ControlNetPlayer[], readonly panels: TriptychPanel[], duration: number) {
    this.rendered = players.map(() => 0)
    this.duration = duration > 0 ? duration : 8
  }

  static async create(canvases: HTMLCanvasElement[], scenes: { human: string; studio: string }, panels: TriptychPanel[], options: TriptychOptions = {}): Promise<TriptychPlayer> {
    const { createControlNetPlayer } = await import("@motion-sdk/core/controlnet")
    let self: TriptychPlayer | null = null
    const players: ControlNetPlayer[] = []
    try {
      // One after another: the first resolves the backend (and the wasm
      // module) that the other two then reuse.
      for (let i = 0; i < panels.length; i++) {
        const panel = panels[i]
        players.push(await createControlNetPlayer(canvases[i], scenes[panel.scene], {
          backend: options.backend ?? (players[0]?.backend ?? "auto"),
          view: panel.view === "off" ? "off" : panel.view,
          autoplay: false,
          textureBase: `${location.origin}/`,
          maxPixelRatio: options.maxPixelRatio ?? 1.5,
          onError: options.onError,
          onFrame: (_dt, p) => {
            if (!self) return
            const t = self.clock.time()
            p.seek(t)
            self.rendered[i] = t
            self.syncHumanVideo()
            if (!self.loaded) self.checkLoaded()
          },
        }))
      }
    } catch (e) {
      for (const p of players) p.destroy()
      throw e
    }
    self = new TriptychPlayer(players, panels, options.duration ?? 8)
    return self
  }

  /**
   * Drive one or more human-panel <video> elements from the lockstep clock.
   * Videos stay paused; `currentTime` is set each frame so scrub / pause /
   * replay / loop match the WebGL panels exactly.
   */
  attachHumanVideo(videos: HTMLVideoElement | HTMLVideoElement[] | null) {
    const list = videos == null ? [] : Array.isArray(videos) ? videos : [videos]
    this.humanVideos = list.filter(Boolean)
    for (const v of this.humanVideos) {
      v.muted = true
      v.defaultMuted = true
      v.playsInline = true
      v.loop = false
      v.preload = "auto"
      try { v.pause() } catch { /* ignore */ }
    }
    this.syncHumanVideo(true)
  }

  private loopedTime(): number {
    const d = this.duration
    if (!(d > 0)) return Math.max(0, this.clock.time())
    const t = this.clock.time()
    return ((t % d) + d) % d
  }

  private syncHumanVideo(force = false) {
    const videos = this.humanVideos
    if (!videos.length) return
    const t = this.loopedTime()
    for (const v of videos) {
      if (v.readyState < 1) continue
      const end = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : this.duration
      // Stay on the last displayable frame rather than seeking past EOF.
      const target = Math.min(t, Math.max(0, end - 1 / 24))
      const drift = Math.abs(v.currentTime - target)
      // ~one frame at 24 fps, or always when forced (attach / seek / pause).
      if (force || drift > 0.042 || (t < 0.05 && v.currentTime > this.duration - 0.2)) {
        try { v.currentTime = target } catch { /* seek before metadata */ }
      }
      if (!v.paused) {
        try { v.pause() } catch { /* ignore */ }
      }
    }
  }

  /** Hold the clock at its start until every panel has its model and BVH clip, so none starts in the bind pose. */
  private checkLoaded() {
    if (!this.players.every((p) => p.modelsLoaded > 0 && p.bvhsLoaded > 0)) return
    this.loaded = true
    this.syncHumanVideo(true)
    if (this.wantPlay) this.clock.play()
  }

  get backend() { return this.players[0].backend }
  get time() { return this.clock.time() }
  get playing() { return this.wantPlay }
  get canvas() { return this.players[0].canvas }

  play() {
    this.wantPlay = true
    if (this.loaded) this.clock.play()
  }
  pause() {
    this.wantPlay = false
    this.clock.pause()
    this.syncHumanVideo(true)
  }
  seek(t: number) {
    this.clock.seek(t)
    this.syncHumanVideo(true)
  }
  setCamera(position: Vec3 | null, target?: Vec3, fov?: number) {
    for (const p of this.players) p.setCamera(position, target, fov)
  }
  patch(patch: Parameters<ControlNetPlayer["patch"]>[0]) {
    for (const p of this.players) p.patch(patch)
  }
  setPanelView(index: number, view: ControlNetView) { this.players[index]?.setControlNetView(view) }
  adapter() { return this.players[0].adapter() }
  destroy() {
    this.humanVideos = []
    for (const p of this.players) p.destroy()
  }
}
