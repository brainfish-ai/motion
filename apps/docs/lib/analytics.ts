// Website analytics (PostHog). Only the docs site loads this, never the SDK
// packages. Events queue until the client loads (lazily, after the page is
// idle) and are dropped when analytics is off: no key at build time, Do Not
// Track or Global Privacy Control.

export type EventProps = Record<string, string | number | boolean | null | undefined>
type Client = { capture: (event: string, props?: EventProps) => unknown }

let client: Client | null = null
let off = !process.env.NEXT_PUBLIC_POSTHOG_KEY
let queue: [string, EventProps | undefined][] = []

export function track(event: string, props?: EventProps) {
  if (off || typeof window === "undefined") return
  if (client) client.capture(event, props)
  else if (queue.length < 50) queue.push([event, props])
}

export function attachAnalytics(next: Client) {
  client = next
  for (const [event, props] of queue) next.capture(event, props)
  queue = []
}

export function disableAnalytics() {
  off = true
  queue = []
}

export function trackingDeclined(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string }
  const dnt = nav.doNotTrack ?? (window as Window & { doNotTrack?: string }).doNotTrack ?? nav.msDoNotTrack
  return dnt === "1" || dnt === "yes" || nav.globalPrivacyControl === true
}

// The docs section a path belongs to, so events group by area.
export function pageArea(path: string): string {
  if (path === "/") return "home"
  if (path.startsWith("/demos")) return "demos"
  if (path.startsWith("/prompts")) return "prompts"
  if (path.startsWith("/docs/agents/mcp")) return "mcp"
  if (path.startsWith("/docs")) return "docs"
  return "other"
}
