import data from "@/data/benchmarks.json"

export type Bar = {
  label: string
  value: number | null
  /** Visual group: motion bars are solid, three bars are hatched, other bars are light. */
  kind: "motion" | "three" | "other"
  note?: string
}

export type BarGroup = { label: string; bars: Bar[] }

const fill = {
  motion: "var(--foreground)",
  three: "url(#bar-hatch)",
  other: "color-mix(in srgb, var(--foreground) 35%, transparent)",
} as const

const fmt = (v: number, unit: string) => {
  const n = v >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 }) : v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 2 : 1 })
  return `${n}${unit}`
}

/**
 * A horizontal grouped bar chart drawn as inline SVG, so it follows the site
 * theme. Every value comes from `apps/docs/data/benchmarks.json`.
 */
export function BarChart({
  title,
  unit = "",
  groups,
  log = false,
  caption,
  max,
  legend = "engines",
}: {
  title: string
  unit?: string
  groups: BarGroup[]
  log?: boolean
  caption?: string
  max?: number
  /** Legend: engines (Motion SDK vs Three.js), models (ours vs Opus 5), or none. */
  legend?: "engines" | "models" | "none"
}) {
  const values = groups.flatMap((g) => g.bars.map((b) => b.value ?? 0))
  const top = max ?? Math.max(...values, 1)
  const labelW = 210
  const valueW = 250
  const width = 720
  const plotW = width - labelW - valueW
  const barH = 14
  const gap = 4
  const groupGap = 14
  const top0 = 8
  let y = top0
  const rows: { y: number; group: BarGroup }[] = []
  for (const g of groups) {
    rows.push({ y, group: g })
    y += g.bars.length * (barH + gap) + groupGap
  }
  const height = y + 4
  const scale = (v: number) => {
    if (!log) return (v / top) * plotW
    const lo = 0.1
    const t = Math.log10(Math.max(v, lo) / lo) / Math.log10(top / lo)
    return Math.max(0, t) * plotW
  }
  return (
    <figure className="my-6 border border-border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <figcaption className="text-[15px] font-medium text-foreground">{title}</figcaption>
        {legend !== "none" && (
          <div className="flex gap-3 text-[12px] text-subtle">
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 bg-foreground" />{legend === "models" ? "Motion SDK model" : "Motion SDK"}</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-4 border border-foreground/60" style={{ backgroundImage: "repeating-linear-gradient(135deg, var(--foreground) 0 1.5px, transparent 1.5px 4px)" }} />{legend === "models" ? "Opus 5" : "Three.js"}</span>
          </div>
        )}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} className="h-auto w-full" fontFamily="inherit">
        <defs>
          <pattern id="bar-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="transparent" />
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--foreground)" strokeWidth="1.6" strokeOpacity="0.7" />
          </pattern>
        </defs>
        {rows.map(({ y, group }) => (
          <g key={group.label}>
            <text x={labelW - 10} y={y + (group.bars.length * (barH + gap)) / 2} textAnchor="end" dominantBaseline="middle" fontSize="12.5" fill="var(--foreground)">
              {group.label}
            </text>
            {group.bars.map((b, i) => {
              const by = y + i * (barH + gap)
              const w = b.value == null ? 0 : Math.max(scale(b.value), 1)
              return (
                <g key={b.label}>
                  <rect x={labelW} y={by} width={w} height={barH} fill={fill[b.kind]} stroke={b.kind === "three" ? "var(--foreground)" : "none"} strokeOpacity="0.6" />
                  <text x={labelW + w + 6} y={by + barH / 2} dominantBaseline="middle" fontSize="11.5" fill="var(--subtle)">
                    <tspan fill="var(--foreground)">{b.value == null ? "not yet measured" : fmt(b.value, unit)}</tspan>
                    {b.note ? <tspan dx="6">{b.note}</tspan> : null}
                  </text>
                </g>
              )
            })}
          </g>
        ))}
        <line x1={labelW} y1={top0 - 4} x2={labelW} y2={height - 6} stroke="var(--border)" />
      </svg>
      {caption && <p className="mt-2 text-[13px] text-subtle">{caption}</p>}
    </figure>
  )
}

type Series = {
  engine: string
  mode: string
  name: string
  frame_p50_ms: number | null
  frame_p95_ms: number | null
  js_p50_ms: number | null
  ttff_ms: number | null
  draw_calls: number | null
}

const shortNames: Record<string, string> = {
  "Three.js (one object per path)": "Three.js, one object per path",
  "Three.js (merged geometry)": "Three.js, merged",
  "Motion SDK (JSON patches)": "Motion SDK, JSON patches",
  "Motion SDK (setTransforms)": "Motion SDK, setTransforms",
  "Three.js (object mutation)": "Three.js, object mutation",
  "Three.js (JSON ops in JS)": "Three.js, JSON ops in JS",
}
const shortName = (n: string) => shortNames[n] ?? n

const metricKey = {
  frame: "frame_p50_ms",
  p95: "frame_p95_ms",
  js: "js_p50_ms",
  ttff: "ttff_ms",
  draws: "draw_calls",
} as const

/** Grouped bars for one metric of the Motion vs Three.js browser harness, one backend. */
export function BenchChart({
  metric,
  backend = "webgpu",
  title,
  scenes,
  log = false,
  caption,
  seriesNames = false,
}: {
  metric: keyof typeof metricKey
  backend?: "webgpu" | "webgl2"
  title: string
  scenes?: string[]
  log?: boolean
  caption?: string
  /** Append each bar's series name, for scenes with several variants. */
  seriesNames?: boolean
}) {
  const groups: BarGroup[] = data.gpu.groups
    .filter((g) => g.backend === backend)
    .filter((g) => !scenes || scenes.includes(`${g.scene}${g.n ? `:${g.n}` : ""}${g.k ? `:${g.k}` : ""}`))
    .map((g) => ({
      label: g.label,
      bars: (g.series as Series[]).map((s) => ({
        label: s.name,
        value: s[metricKey[metric]],
        kind: s.engine === "motion" ? "motion" : "three",
        note: seriesNames ? `· ${shortName(s.name)}` : undefined,
      })),
    }))
  const unit = metric === "draws" ? "" : " ms"
  return <BarChart title={title} unit={unit} groups={groups} log={log} caption={caption} />
}

/** Scene-model head-to-head: share of prompts whose scene renders. */
export function AuthoringChart({ metric = "renders" }: { metric?: "renders" | "type_check" | "valid" }) {
  const names: Record<string, string> = {
    "base-0.5b": "Base Qwen2.5-Coder 0.5B",
    "opus5-bare": "Opus 5, no docs (iid only)",
    "opus5-docs": "Opus 5 + cheatsheet",
    "tuned-0.5b-featherless": "Tuned 0.5B, no loop",
    "tuned-0.5b-featherless-loop": "Tuned 0.5B + repair loop",
    "tuned-0.5b-ckpt472-loop": "Tuned 0.5B ckpt 472 + repair loop",
  }
  const rows = data.authoring.filter((r) => r.split === "overall" && r.model in names)
  const groups: BarGroup[] = Object.keys(names)
    .map((m) => rows.find((r) => r.model === m))
    .filter((r) => r !== undefined)
    .map((r) => ({
      label: names[r.model],
      bars: [{ label: r.model, value: r[metric], kind: r.model.startsWith("opus") ? "three" : "motion", note: `n=${r.n}` }],
    }))
  return (
    <BarChart
      title={metric === "renders" ? "Scenes that render, all splits" : metric === "type_check" ? "Replies that type-check, all splits" : "Scenes that validate, all splits"}
      unit="%"
      groups={groups}
      max={100}
      legend="models"
      caption="Share of held-out prompts whose reply passes the real toolchain. Hatched bars are Opus 5. Source: benchmarks/scene-model-head-to-head.md."
    />
  )
}
