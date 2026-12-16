import type { Metadata } from "next"
import { notFound } from "next/navigation"
import "../player.css"
import { DemoStage } from "@/components/demo-stage"
import { StarUsLink } from "@/components/github-star"
import { demos } from "@/lib/demos.mjs"
import { openGraphFor, twitterFor } from "@/lib/og"

// One page per live demo (/demos/<id>): the same stage as /demos with that demo
// open, so a demo can be linked and shared on its own. The highlighted source
// the stage fetches lives beside the scene as /demos/<id>.code.html.
export const dynamicParams = false

export function generateStaticParams() {
  return demos.map((d) => ({ id: d.id }))
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const demo = demos.find((d) => d.id === id)
  if (!demo) return {}
  const url = `/demos/${demo.id}`
  const images = [{ url: `/og/demos/${demo.id}.jpg`, width: 1200, height: 630, alt: `${demo.title}: ${demo.video ? "a film rendered by Motion SDK" : "a live Motion SDK scene"}` }]
  const title = `${demo.title} · Motion SDK`
  // Next resolves image URLs against metadataBase but not video URLs.
  const videos = demo.video ? [{ url: `https://motionsdk.dev${demo.video.src}`, type: "video/mp4", width: demo.video.width, height: demo.video.height }] : undefined
  return {
    title: demo.title,
    description: demo.description,
    alternates: { canonical: url },
    openGraph: { ...openGraphFor({ url, title, description: demo.description, images }), ...(videos && { videos }) },
    twitter: twitterFor({ title, description: demo.description, images }),
  }
}

export default async function DemoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!demos.some((d) => d.id === id)) notFound()
  return <main id="main-content" className="home demos">
    <DemoStage demos={demos} initialId={id} />
    <StarUsLink className="demos-star" />
  </main>
}
