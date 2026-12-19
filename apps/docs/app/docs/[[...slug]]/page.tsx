import type * as PageTree from "fumadocs-core/page-tree"
import { readFileSync } from "node:fs"
import path from "node:path"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { StarUsLink } from "@/components/github-star"
import { getMDXComponents } from "@/components/mdx"
import { Sidebar } from "@/components/sidebar"
import { Toc } from "@/components/toc"
import { sectionOf } from "@/lib/sections"
import { source } from "@/lib/source"
import { learnJsonLd } from "@/lib/learn.mjs"
import { frontmatter } from "@/lib/markdown.mjs"
import { docsRoot } from "@/lib/schema.mjs"
import { openGraphFor, twitterFor } from "@/lib/og"

const site = "https://motionsdk.dev"

// Learn articles (/docs/learn/*) carry dates and a kind in their frontmatter,
// a per-article Open Graph image in public/og/learn/, and JSON-LD.
function learnInfo(slugs: string[], file: string) {
  if (slugs[0] !== "learn") return undefined
  const { data, body } = frontmatter(readFileSync(path.join(docsRoot, "content/docs", file), "utf8"))
  const image = `/og/learn/${slugs[1] ?? "index"}.png`
  return { fm: data as Record<string, string>, body, image }
}

export const dynamicParams = false

// The sidebar for a page's section. Get Started (/docs) sits on top of Concepts.
function sidebarFor(slugs: string[]): PageTree.Node[] {
  const section = sectionOf(slugs)
  const tree = source.pageTree
  const folder = tree.children.find(
    (n): n is PageTree.Folder =>
      n.type === "folder" && n.index?.url === `/docs/${section}`
  ) ?? tree.children.find(
    (n): n is PageTree.Folder =>
      n.type === "folder" &&
      n.children.some((c) => c.type === "page" && c.url.startsWith(`/docs/${section}/`))
  )
  const nodes: PageTree.Node[] = []
  if (section === "concepts") {
    const start = tree.children.find((n) => n.type === "page" && n.url === "/docs")
    if (start) nodes.push(start)
  }
  if (folder) {
    if (folder.index) nodes.push(folder.index)
    nodes.push(...folder.children)
  }
  return nodes
}

// Previous and next pages in the sidebar's order.
function neighbours(nodes: PageTree.Node[], url: string) {
  const flat: { name: React.ReactNode; url: string }[] = []
  const walk = (list: PageTree.Node[]) => {
    for (const n of list) {
      if (n.type === "page") flat.push({ name: n.name, url: n.url })
      if (n.type === "folder") {
        if (n.index) flat.push({ name: n.index.name, url: n.index.url })
        walk(n.children)
      }
    }
  }
  walk(nodes)
  const i = flat.findIndex((p) => p.url === url)
  return { previous: i > 0 ? flat[i - 1] : undefined, next: i >= 0 ? flat[i + 1] : undefined }
}

export default async function Page(props: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await props.params
  const page = source.getPage(slug)
  if (!page) notFound()
  const { body: MDX, toc } = await page.data.load()
  const nodes = sidebarFor(slug)
  const { previous, next } = neighbours(nodes, page.url)
  const markdown = `${page.url === "/docs" ? "/docs/index" : page.url}.md`
  const learn = learnInfo(slug, page.path)
  const jsonLd = learn && learnJsonLd({ url: page.url, fm: learn.fm, body: learn.body, site, image: learn.image })

  return (
    <div className="container flex flex-1 max-lg:px-0">
      <aside className="hidden w-60 shrink-0 border-e border-border lg:block">
        <div className="sticky top-14 max-h-[calc(100dvh-3.5rem)] overflow-y-auto">
          <Sidebar nodes={nodes} />
        </div>
      </aside>
      <main id="main-content" className="min-w-0 flex-1">
        <details className="mobile-docs"><summary>In this section</summary><Sidebar nodes={nodes} /></details>
        <article className="mx-auto w-full max-w-3xl px-6 pt-12 pb-24 sm:px-10">
          <header className="mb-8">
            <h1 className="text-[28px] leading-tight font-medium tracking-[-0.02em] text-balance">
              {page.data.title}
            </h1>
            {page.data.description && (
              <p className="mt-3 text-[17px] leading-[1.6] text-foreground/65">
                {page.data.description}
              </p>
            )}
            {learn?.fm.updated && (
              <p className="mt-3 text-[13px] text-subtle">
                Updated <time dateTime={learn.fm.updated}>{new Date(`${learn.fm.updated}T00:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</time>
                {learn.fm.time ? ` · ${learn.fm.time.replace(/^PT(\d+)M$/, "$1 minutes")}` : ""}
              </p>
            )}
          </header>
          {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />}
          <MDX components={getMDXComponents()} />
          <nav className="mt-16 flex justify-between gap-4 border-t border-border pt-6 text-sm">
            {previous ? (
              <Link href={previous.url} className="text-foreground/65 hover:text-foreground">
                ← {previous.name}
              </Link>
            ) : <span />}
            {next && (
              <Link href={next.url} className="text-foreground/65 hover:text-foreground">
                {next.name} →
              </Link>
            )}
          </nav>
          <div className="mt-6 flex flex-wrap justify-between gap-x-6 gap-y-2 text-sm text-subtle">
            <a href={markdown}>Open as Markdown</a>
            <StarUsLink />
          </div>
        </article>
      </main>
      <Toc toc={toc} markdown={markdown} />
    </div>
  )
}

export function generateStaticParams() {
  return source.generateParams()
}

export async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>
}): Promise<Metadata> {
  const { slug = [] } = await props.params
  const page = source.getPage(slug)
  if (!page) notFound()
  const learn = learnInfo(slug, page.path)
  if (learn) {
    const images = [{ url: learn.image, width: 1200, height: 630, alt: page.data.title }]
    return {
      title: learn.fm.seo_title ? { absolute: learn.fm.seo_title } : page.data.title,
      description: page.data.description,
      keywords: learn.fm.keywords,
      alternates: { canonical: page.url },
      openGraph: { type: "article", title: page.data.title, description: page.data.description, url: page.url, images, publishedTime: learn.fm.published, modifiedTime: learn.fm.updated ?? learn.fm.published },
      twitter: { card: "summary_large_image", site: "@usemotionsdk", title: page.data.title, description: page.data.description, images: [learn.image] },
    }
  }
  return { title: page.data.title, description: page.data.description, alternates: { canonical: page.url }, openGraph: openGraphFor({ title: page.data.title, description: page.data.description, url: page.url }), twitter: twitterFor({ title: page.data.title, description: page.data.description }) }
}
