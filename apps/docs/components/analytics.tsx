"use client"

import { useEffect } from "react"
import { attachAnalytics, disableAnalytics, pageArea, track, trackingDeclined } from "@/lib/analytics"

// Inlined at build. Unset (local builds, forks, CI) means nothing loads or sends.
const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com"

// On the deployed site requests go through the same-origin /ingest rewrite in
// vercel.json; local previews have no rewrite, so they talk to PostHog directly.
function apiHost(): string {
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
  return local ? HOST : "/ingest"
}

function outbound(href: string): string | null {
  let url: URL
  try { url = new URL(href, location.href) } catch { return null }
  if (url.origin === location.origin || !/^https?:$/.test(url.protocol)) return null
  if (url.hostname === "github.com" || url.hostname.endsWith(".github.com")) return "github"
  if (url.hostname === "npmjs.com" || url.hostname.endsWith(".npmjs.com")) return "npm"
  return "other"
}

export function Analytics() {
  useEffect(() => {
    if (!KEY || trackingDeclined()) { disableAnalytics(); return }
    let cancelled = false

    async function load() {
      const { posthog, autocapture, historyAutocapture } = await import("@/lib/posthog.bundle.mjs")
      if (cancelled) return
      const api = apiHost()
      posthog.init(KEY!, {
        api_host: api,
        // The site has trailingSlash: false, so Vercel would 308 "/ingest/e/"
        // before the rewrite; PostHog takes the same paths without the slash.
        rewriteRequestPath: api === "/ingest" ? (url) => { if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, ""); return url } : undefined,
        ui_host: HOST.replace(".i.posthog.com", ".posthog.com"),
        // Slim bundle: only autocapture and route-change pageviews are included.
        // No session replay, surveys, flags, toolbar or remote scripts.
        __extensionClasses: { autocapture, historyAutocapture },
        capture_pageview: "history_change",
        capture_pageleave: true,
        autocapture: true,
        respect_dnt: true,
        person_profiles: "identified_only",
        disable_session_recording: true,
        session_recording: { maskAllInputs: true },
        disable_surveys: true,
        disable_web_experiments: true,
        disable_external_dependency_loading: true,
        advanced_disable_flags: true,
        capture_dead_clicks: false,
        capture_exceptions: false,
        capture_performance: false,
        loaded: (ph) => attachAnalytics(ph),
      })
    }

    const idle = (cb: () => void) => {
      const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
      if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 4000 })
      else setTimeout(cb, 1500)
    }
    const start = () => idle(() => { void load().catch(() => disableAnalytics()) })
    if (document.readyState === "complete") start()
    else window.addEventListener("load", start, { once: true })

    // Named events for outbound GitHub / npm links, alongside autocapture.
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!link) return
      const destination = outbound(link.href)
      if (!destination) return
      track("outbound_link_clicked", { destination, href: link.href, text: link.textContent?.trim().slice(0, 80), area: pageArea(location.pathname) })
    }
    document.addEventListener("click", onClick, { capture: true })
    return () => { cancelled = true; window.removeEventListener("load", start); document.removeEventListener("click", onClick, { capture: true }) }
  }, [])
  return null
}
