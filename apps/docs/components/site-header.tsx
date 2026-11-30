"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { github, sections } from "@/lib/sections"

export function SiteHeader() {
  const path = usePathname()
  const active = (href: string, id: string) =>
    id === "concepts"
      ? path === "/docs" || path.startsWith("/docs/concepts")
      : path.startsWith(href)
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur">
      <div className="container flex h-14 items-center gap-6">
        <Link href="/" className="flex items-center gap-2 font-medium tracking-[-0.01em]">
          <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
            <path d="M3 18 L9 6 L12 12 L15 6 L21 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
          </svg>
          Motion SDK
        </Link>
        <nav className="flex items-center gap-1 overflow-x-auto text-[14px]">
          {sections.map((s) => (
            <Link
              key={s.id}
              href={s.href}
              data-active={active(s.href, s.id) || undefined}
              className="px-2.5 py-1.5 whitespace-nowrap text-foreground/60 transition-colors hover:text-foreground data-[active]:text-foreground"
            >
              {s.title}
            </Link>
          ))}
        </nav>
        <div className="ms-auto flex items-center gap-4 text-[14px] text-foreground/60">
          <a href="/llms.txt" className="hover:text-foreground">llms.txt</a>
          <a href={github} className="hover:text-foreground">GitHub</a>
        </div>
      </div>
    </header>
  )
}
