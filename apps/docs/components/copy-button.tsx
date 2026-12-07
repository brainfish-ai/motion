"use client"

import { useEffect, useRef, useState } from "react"
import { pageArea, track, type EventProps } from "@/lib/analytics"

// `event` names the copy for analytics (install_command_copied, prompt_copied,
// code_copied…); copies on the MCP setup page are also sent as mcp_setup_copied.
export function CopyButton({ text, label = "Copy prompt", event = "prompt_copied", props }: { text: string; label?: string; event?: string; props?: EventProps }) {
  const [status, setStatus] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(text)
      setStatus("Copied")
      const area = pageArea(location.pathname)
      const detail = { ...props, label, area, path: location.pathname, chars: text.length }
      track(event, detail)
      if (area === "mcp") track("mcp_setup_copied", detail)
    } catch { setStatus("Copy unavailable — select the text instead") }
    timer.current = setTimeout(() => setStatus(""), 4000)
  }
  return <span className="copy-control"><button type="button" className="button" onClick={copy}>{label}<span aria-hidden="true"> ⧉</span></button><span role="status" className="copy-status">{status}</span></span>
}
