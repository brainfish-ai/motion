"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useRef } from "react"
import { extraNav, github, sections, x } from "@/lib/sections"
import { DocsSearch } from "./docs-search"
import { GitHubStarButton } from "./github-star"
import { QuickstartButton } from "./quickstart"

export function SiteHeader({ stars }: { stars: number | null }) {
  const path = usePathname()
  const menu = useRef<HTMLDetailsElement>(null)
  const active = (href: string, id: string) => id === "concepts" ? path === "/docs" || path.startsWith("/docs/concepts") : path.startsWith(href)
  const links = [...sections, ...extraNav].map((s) => <Link key={s.id} href={s.href} prefetch={"prefetch" in s ? s.prefetch : undefined} aria-current={active(s.href, s.id) ? "page" : undefined} onClick={() => { if (menu.current) menu.current.open = false }}>{s.title}</Link>)
  return <header className="site-header"><div className="container header-inner">
    <Link href="/" className="wordmark" aria-label="Motion SDK home"><svg viewBox="0 0 26 16" width="29" height="18" aria-hidden="true" style={{ flexShrink: 0 }}><defs><linearGradient id="wordmark-trail" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="currentColor" stopOpacity="0" /><stop offset="1" stopColor="currentColor" stopOpacity="0.55" /></linearGradient></defs><path d="M1 8 18 2.6v10.8Z" fill="url(#wordmark-trail)" /><circle cx="19" cy="8" r="5.5" fill="currentColor" /></svg><span style={{ letterSpacing: "-0.025em" }}>motion<span style={{ color: "var(--subtle)", fontWeight: 500, marginLeft: "0.3em" }}>sdk</span></span></Link>
    <nav className="desktop-nav" aria-label="Main">{links}</nav>
    <div className="header-tools"><QuickstartButton /><DocsSearch /><GitHubStarButton stars={stars} location="header" /><a className="social-link" href={x} aria-label="Motion SDK on X" title="Motion SDK on X"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="currentColor"><path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77L17.75 3Zm-1.08 16.17h1.7L7.4 4.73H5.58l11.09 14.44Z" /></svg></a></div>
    <details className="mobile-nav" ref={menu}><summary aria-label="Open main navigation">Menu</summary><nav aria-label="Mobile main navigation">{links}<a href={github}>GitHub</a><a href={x}>X (@usemotionsdk)</a><a href="/llms.txt">llms.txt</a></nav></details>
  </div></header>
}
