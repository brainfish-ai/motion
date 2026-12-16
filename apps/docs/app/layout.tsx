import type { Metadata } from "next"
import { GeistMono } from "geist/font/mono"
import { GeistSans } from "geist/font/sans"
import type { ReactNode } from "react"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { Analytics } from "@/components/analytics"
import { buildStars } from "@/lib/github-stars"
import { openGraphFor, twitterFor } from "@/lib/og"
import "./global.css"

const DESCRIPTION =
  "A library of motion for agents to build scenes, animations, and interactive worlds. Compose, validate, and render with Motion SDK."

export const metadata: Metadata = {
  title: { default: "Motion SDK", template: "%s · Motion SDK" },
  description: DESCRIPTION,
  metadataBase: new URL("https://motionsdk.dev"),
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-light.svg", type: "image/svg+xml", media: "(prefers-color-scheme: light)" },
      { url: "/icon-dark.svg", type: "image/svg+xml", media: "(prefers-color-scheme: dark)" },
      { url: "/favicon.ico", sizes: "48x48" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: openGraphFor({ title: "Motion SDK", description: DESCRIPTION }),
  twitter: twitterFor({ title: "Motion SDK", description: DESCRIPTION }),
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <head><script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem('motion-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}` }} /></head>
      <body className="flex min-h-dvh flex-col bg-background font-sans text-foreground antialiased">
        <a href="#main-content" className="skip-link">Skip to content</a>
        <SiteHeader stars={buildStars()} />
        {children}
        <SiteFooter />
        <Analytics />
      </body>
    </html>
  )
}
