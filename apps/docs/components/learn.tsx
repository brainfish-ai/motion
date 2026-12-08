import { diagrams } from "@/lib/learn-diagrams.mjs"

const mono = "var(--font-geist-mono), ui-monospace, monospace"

type Box = { x: number; y: number; w: number; h: number; title: string; lines?: string[]; strong?: boolean; mono?: boolean }
type Arrow = { points: [number, number][]; label?: string; at?: [number, number]; dashed?: boolean; anchor?: "start" | "middle" | "end" }

function DiagramBox({ x, y, w, h, title, lines = [], strong, mono: isMono }: Box) {
  const top = y + h / 2 - ((lines.length ? lines.length * 16 + 4 : 0) - 10) / 2 - 4
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="8"
        fill={strong ? "color-mix(in srgb, var(--foreground) 6%, var(--card))" : "var(--card)"}
        stroke="var(--foreground)" strokeOpacity={strong ? 0.85 : 0.4} strokeWidth={strong ? 1.4 : 1} />
      <text x={x + w / 2} y={top} textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--foreground)" fontFamily={isMono ? mono : "inherit"}>{title}</text>
      {lines.map((l, i) => (
        <text key={`${l}-${i}`} x={x + w / 2} y={top + 20 + i * 16} textAnchor="middle" fontSize="12" fill="var(--subtle)">{l}</text>
      ))}
    </g>
  )
}

function DiagramArrow({ points, label, at, dashed, anchor = "middle" }: Arrow) {
  const [x1, y1] = points[points.length - 2]
  const [x2, y2] = points[points.length - 1]
  const a = Math.atan2(y2 - y1, x2 - x1)
  const head = (da: number) => `${x2 - 7 * Math.cos(a + da)} ${y2 - 7 * Math.sin(a + da)}`
  return (
    <g stroke="var(--foreground)" strokeOpacity="0.55" fill="none">
      <polyline points={points.map((p) => p.join(",")).join(" ")} strokeDasharray={dashed ? "4 3" : undefined} />
      <path d={`M${head(0.45)} L${x2} ${y2} L${head(-0.45)}`} />
      {label && at && <text x={at[0]} y={at[1]} textAnchor={anchor} fontSize="11" fill="var(--subtle)" stroke="none">{label}</text>}
    </g>
  )
}

/** A Learn diagram from lib/learn-diagrams.mjs, drawn in the site's colours (light and dark). */
export function Diagram({ name, caption }: { name: string; caption?: string }) {
  const d = (diagrams as Record<string, { width: number; height: number; alt: string; boxes: Box[]; arrows: Arrow[] }>)[name]
  if (!d) throw new Error(`unknown diagram ${name}`)
  return (
    <figure className="my-8">
      <div className="overflow-x-auto border border-border bg-card p-3">
        <svg viewBox={`0 0 ${d.width} ${d.height}`} role="img" aria-label={d.alt} className="h-auto w-full min-w-[640px]">
          {d.arrows.map((a, i) => <DiagramArrow key={i} {...a} />)}
          {d.boxes.map((b, i) => <DiagramBox key={i} {...b} />)}
        </svg>
      </div>
      {caption && <figcaption className="mt-1.5 text-[13px] text-subtle">{caption}</figcaption>}
    </figure>
  )
}

/**
 * A real Motion SDK render: a still (`src`), or a looping muted video with the
 * still as its poster. Files live in public/learn/ (scripts/render-learn.mjs).
 */
export function Render({ src, video, alt, caption }: { src: string; video?: string; alt: string; caption?: string }) {
  return (
    <figure className="my-8">
      <div className="overflow-hidden border border-border bg-black">
        {video ? (
          <video className="block h-auto w-full" src={video} poster={src} autoPlay muted loop playsInline preload="none" aria-label={alt} width={960} height={540} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="block h-auto w-full" src={src} alt={alt} width={1280} height={720} loading="lazy" />
        )}
      </div>
      {caption && <figcaption className="mt-1.5 text-[13px] text-subtle">{caption}</figcaption>}
    </figure>
  )
}

/** The short answer at the top of an article, for readers and answer engines alike. */
export function Answer({ children }: { children: React.ReactNode }) {
  return (
    <div data-answer className="my-6 border-s-2 border-foreground/60 bg-card px-5 py-4 text-[16px] leading-[1.7] text-foreground/85 [&>p]:my-0">
      {children}
    </div>
  )
}
