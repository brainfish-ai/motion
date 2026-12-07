"use client"

import { useRef } from "react"
import { CopyButton } from "./copy-button"
import { track } from "@/lib/analytics"

export const agentPrompt = `Use Motion SDK to build a six-second seamless loop: a blue orb floating above a ring, with a slow orbiting camera.
Read https://motionsdk.dev/llms.txt and follow the motion-sdk skill.
Work in the Motion SDK repository; its TypeScript packages are workspace packages.
Write a typed scene with @motion-sdk/scene. Validate it, verify the motion, render key frames for inspection, then export a loop. Do not claim the result is correct without checking it.`
const install = "npx skills@latest add brainfish-ai/motion"

export function Quickstart() {
  return <div className="quickstart-content">
    <p>Give your agent the skill. Then tell it what should move.</p>
    <div className="command-row"><code>{install}</code><CopyButton text={install} label="Copy command" event="install_command_copied" props={{ command: install }} /></div>
    <p className="muted">The CLI and TypeScript packages currently run from the repository. Follow <a href="/docs#quick-start">repository setup</a> before rendering.</p>
    <div className="prompt-box"><div className="panel-heading"><span>Try this prompt</span><CopyButton text={agentPrompt} /></div><pre>{agentPrompt}</pre></div>
  </div>
}

export function QuickstartButton() {
  const dialog = useRef<HTMLDialogElement>(null)
  return <><button type="button" className="header-action" onClick={() => { dialog.current?.showModal(); track("quickstart_opened") }}>Quickstart</button>
    <dialog ref={dialog} className="site-dialog" aria-labelledby="quickstart-title" onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close() }}>
      <div className="dialog-heading"><h2 id="quickstart-title">Start with your agent.</h2><button className="button" onClick={() => dialog.current?.close()} aria-label="Close quickstart">Close</button></div>
      <Quickstart />
    </dialog></>
}
