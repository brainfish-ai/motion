import type { Metadata } from "next"
import { GeistMono } from "geist/font/mono"
import { GeistSans } from "geist/font/sans"
import type { ReactNode } from "react"
import { SiteHeader } from "@/components/site-header"
import "./global.css"

const DESCRIPTION =
  "An agent-native alternative to Three.js, written in Rust on WebGPU. Agents write JSON scenes; Motion SDK validates and renders them the same way every time."

export const metadata: Metadata = {
  title: { default: "Motion SDK", template: "%s · Motion SDK" },
  description: DESCRIPTION,
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="flex min-h-dvh flex-col bg-background font-sans text-foreground antialiased">
        <SiteHeader />
        {children}
      </body>
    </html>
  )
}
