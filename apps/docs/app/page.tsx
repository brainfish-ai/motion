import { readFileSync } from "node:fs"
import path from "node:path"
import type { Metadata } from "next"
import Link from "next/link"
import { highlight } from "fumadocs-core/highlight"
import { HomeDemo } from "@/components/home-demo"
import { HomeGallery } from "@/components/home-gallery"
import { CopyButton } from "@/components/copy-button"
import { GitHubStarButton } from "@/components/github-star"
import { buildStars } from "@/lib/github-stars"
import { Quickstart } from "@/components/quickstart"
import { repoRoot } from "@/lib/schema.mjs"
import { openGraphFor } from "@/lib/og"

export const metadata: Metadata = { alternates: { canonical: "/" }, openGraph: openGraphFor({ url: "/", title: "Motion SDK" }) }
const prompt = "Read https://motionsdk.dev/llms.txt and use the motion-sdk skill to build a scene. Start with a small typed scene, validate it, verify the motion, and inspect rendered frames before exporting."
const pieces = [
  ["Scenes", "Objects, transforms, and a camera. One document, with useful defaults.", "/docs/concepts/scene-document"],
  ["Materials", "Clay, chrome, glass. A surface and a light rig, without shader code.", "/docs/features/materials"],
  ["Timelines", "Keyframes, easing, and springs. Motion you can inspect at any time.", "/docs/features/timeline"],
  ["Cameras", "Frame a subject, follow a path, or cut between shots.", "/docs/features/shots"],
  ["Interactions", "Turn pointer, keyboard, and scroll input into state changes.", "/docs/features/state-machines"],
  ["Patches", "Build a scene a little at a time, with errors your agent can act on.", "/docs/concepts/streaming"],
]

export default async function Home() {
  const timelineTs = readFileSync(path.join(repoRoot, "examples/ts/docs/timeline.ts"), "utf8").trim()
  const timelineHtml = await highlight(timelineTs, {
    lang: "ts",
    themes: { light: "github-light-default", dark: "github-dark-default" },
    defaultColor: false,
  })
  return <main id="main-content" className="home">
    <section className="home-hero">
      <h1>A library of motion for agents to build scenes, animations, and interactive worlds.</h1>
      <div className="home-intro"><div><p>Give an agent a finished animation and it can change the animation.</p><p>Give it the pieces (<strong>a scene, a material, a timeline, a camera</strong>) and it can build something you haven’t imagined yet.</p></div><div><p>Motion SDK turns those pieces into a small, declarative scene. Your agent composes it. The engine validates it and brings it to life, in the browser or as a rendered video.</p><div className="home-actions"><Link href="/start" className="button button-primary">Start in 5 minutes</Link><GitHubStarButton stars={buildStars()} location="hero" /><Link href="/docs" className="button">Read the docs</Link><CopyButton text={prompt} /></div></div></div>
    </section>
    <section className="home-section" aria-labelledby="pieces-title"><h2 id="pieces-title">The pieces that make<br />a scene move.</h2><p className="section-intro">Your agent describes what happens. Motion SDK handles how it gets rendered. Combine the same pieces into a product film, an interactive diagram, or a world.</p><div className="capability-list">{pieces.map(([name, description, href]) => <Link key={name} href={href}><strong>{name}</strong><span>{description}</span></Link>)}</div></section>
    <section className="home-section" aria-labelledby="workflow-title"><h2 id="workflow-title">How do you build with it?<br />Ask your agent.</h2><p className="section-intro">Start with a small brief. Make one thing move. Then check it, change it, and build from there.</p>
      <div className="workflow"><div><h3><span>1</span>Describe the motion.</h3><p>“Move a sphere across the scene. Ease it in and out, change its color, and give it a little squash.”</p></div><div><h3><span>2</span>Compose a scene.</h3><p>The agent writes typed TypeScript, then validates the scene. Geometry, materials, and three tracks become one inspectable document.</p></div><div><h3><span>3</span>Play it. Check it. Ship it.</h3><p>This authored demonstration runs in the actual Motion SDK renderer. Pause, scrub, or copy the TypeScript scene to keep building.</p></div></div>
      <HomeDemo tsSource={timelineTs} tsHighlighted={timelineHtml} />
    </section>
    <section className="home-section" aria-labelledby="gallery-title"><h2 id="gallery-title">A few places<br />your agent can start.</h2><p className="section-intro">These are real Motion SDK renders. Each example is a scene you can read, change, and combine with something else.</p><HomeGallery /><p className="mt-8"><Link href="/demos" className="button">Play the live demos →</Link></p></section>
    <section className="home-section home-setup" aria-labelledby="agents-title"><div><h2 id="agents-title">Give your agent<br />a little direction.</h2><p className="section-intro">The skill teaches scene authoring, lighting, motion, and the feedback loop: validate, verify, render, inspect, repeat.</p><p className="section-intro">The docs are available as Markdown too. No screenshots needed to learn the API.</p><div className="home-actions"><Link className="button" href="/docs/agents">Build with an agent</Link><a className="button" href="/llms.txt">Read llms.txt</a></div></div><Quickstart /></section>
    <section className="home-section home-end"><h2>Make something move.</h2><div className="home-actions"><Link href="/start" className="button button-primary">Start building</Link><Link href="/docs/features" className="button">Explore the library</Link></div></section>
  </main>
}
