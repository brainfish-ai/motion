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

// Realistic faces are native only (the `face` feature isn't in the browser
// bundles), so they show here as stills rather than live demos.
const nativeRenders = [
  { title: "Faces", href: "/docs/features/faces", description: "Lip sync, blinks, gaze and head turns." },
  { title: "Skin", href: "/docs/features/skin", description: "Scattering, pores, oil sheen and wet lips." },
  { title: "Hair", href: "/docs/features/hair", description: "Strand grooms drawn as tapered ribbons." },
  { title: "Eyes", href: "/docs/features/eyes", description: "Iris, limbal ring and lid shade." },
]

export default function DemosPage() {
  return <main id="main-content" className="home demos">
    <DemoStage demos={demos} />
    <section className="demos-group demos-native" aria-labelledby="native-renders">
      <h2 id="native-renders">Native renders</h2>
      <p className="demos-native-intro">Realistic faces render in the CLI and exports, not in the browser, so the live bundles stay small. These are stills from the native renderer.</p>
      <a className="demos-native-figure" href="/docs/features/faces">
        <img src="/renders/faces.jpg" alt="A realistic woman's head rendered natively three times: front on at rest, turned three-quarters, and mid-word with her lips parted" width={1804} height={640} loading="lazy" />
      </a>
      <ul className="demos-native-links">
        {nativeRenders.map((r) => <li key={r.href}>
          <a href={r.href}><span className="demos-title">{r.title}</span><span className="demos-desc">{r.description}</span></a>
        </li>)}
      </ul>
    </section>
    <StarUsLink className="demos-star" />
  </main>
}
