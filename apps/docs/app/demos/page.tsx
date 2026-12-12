import type { Metadata } from "next"
import "./player.css"
import { DemoStage } from "@/components/demo-stage"
import { StarUsLink } from "@/components/github-star"
import { demos } from "@/lib/demos.mjs"
import { openGraphFor, twitterFor } from "@/lib/og"

export const metadata: Metadata = {
  title: "Demos",
  description: "Live Motion SDK scenes running in the real renderer. Play, scrub, and copy the typed source.",
  alternates: { canonical: "/demos" },
  openGraph: openGraphFor({ url: "/demos", title: "Demos · Motion SDK" }),
  twitter: twitterFor({ title: "Demos · Motion SDK" }),
}

export default function DemosPage() {
  return <main id="main-content" className="home demos">
    <DemoStage demos={demos} />
    <StarUsLink className="demos-star" />
  </main>
}
