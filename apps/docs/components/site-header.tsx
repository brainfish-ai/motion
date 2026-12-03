"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useRef } from "react"
import { extraNav, github, sections } from "@/lib/sections"
import { DocsSearch } from "./docs-search"
import { QuickstartButton } from "./quickstart"

export function SiteHeader() {
  const path = usePathname()
  const menu = useRef<HTMLDetailsElement>(null)
  const active = (href: string, id: string) => id === "concepts" ? path === "/docs" || path.startsWith("/docs/concepts") : path.startsWith(href)
  const links = [...sections, ...extraNav].map((s) => <Link key={s.id} href={s.href} aria-current={active(s.href, s.id) ? "page" : undefined} onClick={() => { if (menu.current) menu.current.open = false }}>{s.title}</Link>)
  return <header className="site-header"><div className="container header-inner">
    <Link href="/" className="wordmark" aria-label="Motion SDK home"><svg viewBox="0 0 26 16" width="29" height="18" aria-hidden="true" style={{ flexShrink: 0 }}><defs><linearGradient id="wordmark-trail" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="currentColor" stopOpacity="0" /><stop offset="1" stopColor="currentColor" stopOpacity="0.55" /></linearGradient></defs><path d="M1 8 18 2.6v10.8Z" fill="url(#wordmark-trail)" /><circle cx="19" cy="8" r="5.5" fill="currentColor" /></svg><span style={{ letterSpacing: "-0.025em" }}>motion<span style={{ color: "var(--subtle)", fontWeight: 500, marginLeft: "0.3em" }}>sdk</span></span></Link>
    <nav className="desktop-nav" aria-label="Main">{links}</nav>
    <div className="header-tools"><QuickstartButton /><DocsSearch /><a className="github-link" href={github}>GitHub ↗</a></div>
    <details className="mobile-nav" ref={menu}><summary aria-label="Open main navigation">Menu</summary><nav aria-label="Mobile main navigation">{links}<a href={github}>GitHub</a><a href="/llms.txt">llms.txt</a></nav></details>
  </div></header>
}
