"use client"

import { useEffect, useRef, useState } from "react"

export function CopyButton({ text, label = "Copy prompt" }: { text: string; label?: string }) {
  const [status, setStatus] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(text)
      setStatus("Copied")
    } catch { setStatus("Copy unavailable — select the text instead") }
    timer.current = setTimeout(() => setStatus(""), 4000)
  }
  return <span className="copy-control"><button type="button" className="button" onClick={copy}>{label}<span aria-hidden="true"> ⧉</span></button><span role="status" className="copy-status">{status}</span></span>
}
