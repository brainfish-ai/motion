import type { Metadata } from "next"
import { PromptLibrary, type PromptItem } from "@/components/prompt-library"
import { categories, promptText, prompts, shareText, siteUrl } from "@/lib/prompts.mjs"

export const metadata: Metadata = {
  title: "Prompts",
  description: "Copy-paste prompts that make an AI agent build a 3D scene with Motion SDK: product shots, charts, games, generative art, physics, worlds, motion graphics and slides. Each one has a verified reference scene you can play.",
  alternates: { canonical: "/prompts" },
  openGraph: { url: "/prompts" },
}

const github = "https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts"

export default function PromptsPage() {
  const items: PromptItem[] = prompts.map((p) => ({
    id: p.id,
    category: p.category,
    title: p.title,
    summary: p.summary,
    result: p.result,
    features: p.features,
    aspect: p.aspect,
    interactive: p.interactive ?? null,
    text: promptText(p),
    poster: `/renders/prompts/${p.id}.webp`,
    scene: `/prompts/${p.id}.json`,
    source: `${github}/${p.id}.ts`,
    share: `https://x.com/intent/post?text=${encodeURIComponent(shareText(p))}&url=${encodeURIComponent(`${siteUrl}/prompts#${p.id}`)}`,
  }))
  return <main id="main-content" className="home prompts">
    <section className="prompts-hero">
      <h1>Prompts</h1>
      <p className="muted">Copy a prompt, paste it into your agent (Claude, ChatGPT, Cursor, anything that can write code), and it builds the scene as typed TypeScript with <code>@motion-sdk/scene</code>. Each prompt ends with a validate and render loop so the agent checks its own work.</p>
      <p className="muted">Every prompt here has a reference scene in the repo that type-checks and validates, and you can play it before you copy. Share the ones you like, and the scenes you build with them.</p>
    </section>
    <PromptLibrary categories={categories} prompts={items} />
  </main>
}
