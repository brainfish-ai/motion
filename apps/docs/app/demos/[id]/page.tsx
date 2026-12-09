import type { Metadata } from "next"
import { notFound } from "next/navigation"
import "../player.css"
import { DemoStage } from "@/components/demo-stage"
import { demos } from "@/lib/demos.mjs"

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
  const image = /\.(webp|png|jpe?g)$/.test(demo.poster) ? [{ url: demo.poster }] : undefined
  return {
    title: demo.title,
    description: demo.description,
    alternates: { canonical: url },
    openGraph: { title: `${demo.title} · Motion SDK`, description: demo.description, siteName: "Motion SDK", type: "website", url, images: image },
    twitter: { card: image ? "summary_large_image" : "summary", site: "@usemotionsdk", title: `${demo.title} · Motion SDK`, description: demo.description, images: image?.map((i) => i.url) },
  }
}

export default async function DemoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!demos.some((d) => d.id === id)) notFound()
  return <main id="main-content" className="home demos">
    <DemoStage demos={demos} initialId={id} />
  </main>
}
