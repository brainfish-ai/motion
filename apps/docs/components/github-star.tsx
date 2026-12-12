"use client"

import { useEffect, useState } from "react"
import { track } from "@/lib/analytics"
import { github } from "@/lib/sections"
import { formatStars } from "@/lib/stars.mjs"

// One refresh per page load, shared by every button. The pages already carry
// the build-time count, so this never blocks render; any failure keeps it.
let live: Promise<number | null> | undefined
function liveStars(): Promise<number | null> {
  live ??= fetch("/api/github-stars")
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => (Number.isInteger(data?.stars) && data.stars >= 0 ? (data.stars as number) : null))
    .catch(() => null)
  return live
}

function useStars(initial: number | null): number | null {
  const [stars, setStars] = useState(initial)
  useEffect(() => {
    let on = true
    void liveStars().then((n) => { if (on && n !== null) setStars(n) })
    return () => { on = false }
  }, [])
  return stars
}

const GitHubMark = () => <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" /></svg>
const StarIcon = ({ size = 14 }: { size?: number }) => <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" fill="currentColor"><path d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z" /></svg>

function label(stars: number | null): string {
  const count = stars === null ? "" : `, ${stars.toLocaleString("en-US")} ${stars === 1 ? "star" : "stars"}`
  return `Star Motion SDK on GitHub${count} (opens in a new tab)`
}

// The pill in the site header (high contrast) or the outlined button in the
// home hero. Where the header is tight (beside the full nav, and on phones)
// the pill keeps only the mark, star and count.
export function GitHubStarButton({ stars: initial, location }: { stars: number | null; location: "header" | "hero" }) {
  const stars = useStars(initial)
  return <a className={location === "header" ? "star-pill" : "button star-button"} href={github} target="_blank" rel="noopener" aria-label={label(stars)} onClick={() => track("github_star_click", { location })}>
    <GitHubMark />
    <span className="star-label">Star on GitHub</span>
    <span className="star-count"><StarIcon size={location === "header" ? 12 : 13} />{stars !== null && <span>{formatStars(stars)}</span>}</span>
  </a>
}

// The quiet "Like it?" line at the end of docs pages and the demos page.
export function StarUsLink({ className }: { className?: string }) {
  return <p className={`star-us${className ? ` ${className}` : ""}`}>Like it? <a href={github} target="_blank" rel="noopener" onClick={() => track("github_star_click", { location: "footer" })}><StarIcon size={12} />Star us on GitHub<span className="sr-only"> (opens in a new tab)</span></a></p>
}
