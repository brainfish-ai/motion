"use client"

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import type { PadKey } from "@/lib/walk"

const KEYS: { key: PadKey; label: string; glyph: string; area: string }[] = [
  { key: "ArrowUp", label: "Walk forward", glyph: "↑", area: "up" },
  { key: "ArrowLeft", label: "Turn left", glyph: "←", area: "left" },
  { key: "ArrowDown", label: "Walk back", glyph: "↓", area: "down" },
  { key: "ArrowRight", label: "Turn right", glyph: "→", area: "right" },
]

/** An on-screen arrow pad for touch screens: press and hold to walk and turn, like the arrow keys. Each key tracks its own finger, so you can hold one while dragging the picture to look. */
export function WalkPad({ onPress, disabled }: { onPress: (key: PadKey, down: boolean) => void; disabled?: boolean }) {
  const [down, setDown] = useState<ReadonlySet<PadKey>>(new Set())
  const fingers = useRef(new Map<PadKey, number>())
  const send = useRef(onPress)
  send.current = onPress
  const set = (key: PadKey, on: boolean) => setDown((prev) => { const next = new Set(prev); if (on) next.add(key); else next.delete(key); return next })
  const press = (key: PadKey) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    if (disabled || fingers.current.has(key)) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* the pointer is already gone */ }
    fingers.current.set(key, e.pointerId)
    set(key, true)
    send.current(key, true)
  }
  const release = (key: PadKey) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (fingers.current.get(key) !== e.pointerId) return
    fingers.current.delete(key)
    set(key, false)
    send.current(key, false)
  }
  // A held key never stays stuck: let go when the page is hidden or the pad goes away.
  useEffect(() => {
    const held = fingers.current
    const letGo = () => { for (const key of held.keys()) send.current(key, false); held.clear(); setDown(new Set()) }
    document.addEventListener("visibilitychange", letGo)
    addEventListener("blur", letGo)
    return () => { document.removeEventListener("visibilitychange", letGo); removeEventListener("blur", letGo); for (const key of held.keys()) send.current(key, false); held.clear() }
  }, [])
  return <div className="walk-pad" role="group" aria-label="Walk pad" onContextMenu={(e) => e.preventDefault()}>
    {KEYS.map((k) => <button key={k.key} type="button" className="walk-key" style={{ gridArea: k.area }} aria-label={k.label} data-pressed={down.has(k.key) ? "true" : undefined} disabled={disabled}
      onPointerDown={press(k.key)} onPointerUp={release(k.key)} onPointerCancel={release(k.key)} onLostPointerCapture={release(k.key)}>{k.glyph}</button>)}
  </div>
}
