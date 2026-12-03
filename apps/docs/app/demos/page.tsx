import type { Metadata } from "next"
import "./player.css"
import { DemoStage } from "@/components/demo-stage"
import { demos } from "@/lib/demos.mjs"

export const metadata: Metadata = {
  title: "Demos",
  description: "Live Motion SDK scenes running in the real renderer. Play, scrub, and copy the typed source.",
  alternates: { canonical: "/demos" },
  openGraph: { url: "/demos" },
}

export default function DemosPage() {
  return <main id="main-content" className="home demos">
    <section className="demos-hero">
      <h1>Demos</h1>
      <p className="section-intro">Real scenes from <code>examples/ts</code>, running live in the Motion SDK renderer. Pick one to play it, scrub the timeline, and copy the typed source. Each one is a starting point for your agent.</p>
    </section>
    <DemoStage demos={demos} />
  </main>
}
