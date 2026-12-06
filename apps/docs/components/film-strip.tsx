"use client"

import type { CSSProperties, MouseEvent } from "react"

/** The film's structure in master time, from `film()` in @motion-sdk/scene/film (written by scripts/prepare.mjs). */
export interface FilmTimelineData {
  title: string
  logline?: string
  fps: number
  duration: number
  sequences: { name: string; act?: number; start: number; end: number }[]
  scenes: { name: string; sequence: string; start: number; end: number }[]
  shots: { id: string; name: string; scene: string; sequence: string; start: number; end: number; note?: string }[]
  beats: { id: string; name: string; shot: string; t: number; caption?: string; note?: string }[]
  clips: { name: string; title?: string; start: number; end: number; exports: string[] }[]
}

const label = (s: string) => s.replace(/[_-]+/g, " ")
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`

/**
 * The shot and beat strip under a film demo: sequences, shots, beats and the
 * exportable clips on one ruler, with a playhead. Clicking a block jumps
 * there; clicking the ruler scrubs to that time.
 */
export function FilmStrip({ film, time, disabled, onSeek }: { film: FilmTimelineData; time: number; disabled?: boolean; onSeek: (t: number) => void }) {
  const d = film.duration || 1
  const pct = (t: number) => `${(Math.min(Math.max(t, 0), d) / d) * 100}%`
  const span = (start: number, end: number): CSSProperties => ({ left: pct(start), width: `${((end - start) / d) * 100}%` })
  const current = film.shots.find((s) => time >= s.start && time < s.end) ?? film.shots[film.shots.length - 1]
  const n = film.shots.indexOf(current) + 1
  const scrub = (e: MouseEvent<HTMLDivElement>) => {
    if (disabled) return
    const r = e.currentTarget.getBoundingClientRect()
    onSeek(Math.round(((e.clientX - r.left) / r.width) * d * film.fps) / film.fps)
  }
  return <div className="film-strip" aria-label={`${film.title}: timeline`}>
    <div className="film-now" aria-live="polite">
      <span className="film-now-shot">Shot {n}/{film.shots.length} · {label(current?.name ?? "")}</span>
      {current?.note && <span className="film-now-note">{current.note}</span>}
      <span className="film-now-time">{clock(time)} / {clock(d)}</span>
    </div>
    <div className="film-rows">
      <div className="film-row-label">Sequence</div>
      <div className="film-track">
        {film.sequences.map((s) => <button key={`${s.name}-${s.start}`} type="button" className="film-block film-seq" style={span(s.start, s.end)} disabled={disabled} onClick={() => onSeek(s.start)} title={`${s.act ? `Act ${s.act}: ` : ""}${label(s.name)} (${clock(s.start)})`}>
          {s.act ? `${s.act} · ` : ""}{label(s.name)}
        </button>)}
      </div>
      <div className="film-row-label">Shots</div>
      <div className="film-track">
        {film.shots.map((s, i) => <button key={s.id} type="button" className="film-block film-shot" aria-current={s === current ? "true" : undefined} style={span(s.start, s.end)} disabled={disabled} onClick={() => onSeek(s.start)} title={`Shot ${i + 1}: ${s.id}${s.note ? ` · ${s.note}` : ""}`}>
          {i + 1}
        </button>)}
      </div>
      <div className="film-row-label">Beats</div>
      <div className="film-track film-ruler" onClick={scrub} role="presentation">
        {film.beats.map((b) => <button key={b.id} type="button" className="film-beat" data-caption={b.caption ? "true" : undefined} style={{ left: pct(b.t) }} disabled={disabled} onClick={(e) => { e.stopPropagation(); onSeek(b.t) }} title={`${b.id}${b.caption ? `: ${b.caption}` : b.note ? `: ${b.note}` : ""}`} aria-label={`Beat ${label(b.name)} at ${b.t.toFixed(1)} s`} />)}
        <span className="film-playhead" style={{ left: pct(time) }} aria-hidden="true" />
      </div>
      <div className="film-row-label">Clips</div>
      <div className="film-track">
        {film.clips.map((c) => <button key={c.name} type="button" className="film-block film-clip" style={span(c.start, c.end)} disabled={disabled} onClick={() => onSeek(c.start)} title={`Clip "${c.name}": ${clock(c.start)} to ${clock(c.end)} · exports ${c.exports.join(", ")}`}>
          {c.title ?? label(c.name)}
        </button>)}
      </div>
    </div>
    <div className="film-jump" role="group" aria-label="Jump to a clip">
      <span className="muted">Clips:</span>
      {film.clips.map((c) => <button key={c.name} type="button" className="button" disabled={disabled} onClick={() => onSeek(c.start)}>{c.title ?? label(c.name)} <span className="muted">{clock(c.start)}</span></button>)}
    </div>
  </div>
}
