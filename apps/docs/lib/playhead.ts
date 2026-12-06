import { useEffect } from "react"

export type TimelineLoop = { duration?: number; loop?: "once" | "loop" | "ping_pong" }

/**
 * Where a scene's timeline is at player time `t` (seconds, unwrapped), the
 * way the engine maps it: `loop` (default) wraps, `ping_pong` plays back
 * and forth, `once` holds the last frame.
 */
export function timelineTime(t: number, timeline: TimelineLoop | undefined, fallback = 0): number {
  const d = Number(timeline?.duration) > 0 ? Number(timeline?.duration) : fallback
  const s = Math.max(0, t)
  if (!(d > 0)) return s
  switch (timeline?.loop ?? "loop") {
    case "once":
      return Math.min(s, d)
    case "ping_pong": {
      const k = s % (2 * d)
      return k > d ? 2 * d - k : k
    }
    default:
      return s % d
  }
}

/**
 * While `playing`, report the player's timeline time (to the hundredth) to
 * `onTime`, at most every `every` ms, so a scrub readout follows playback
 * without re-rendering the page on every frame.
 */
export function usePlayhead(
  player: { readonly current: { time: number } | null },
  playing: boolean,
  timeline: () => TimelineLoop | undefined,
  onTime: (t: number) => void,
  fallback = 0,
  every = 50,
) {
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let shown = Number.NaN
    let last = -Infinity
    const tick = (now: number) => {
      const p = player.current
      if (p && now - last >= every) {
        last = now
        const t = Math.round(timelineTime(p.time, timeline(), fallback) * 100) / 100
        if (t !== shown) { shown = t; onTime(t) }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing])
}
