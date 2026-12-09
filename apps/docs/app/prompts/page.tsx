import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Metadata } from "next"
import { PromptLibrary, type PromptItem } from "@/components/prompt-library"
import { openGraphFor, twitterFor } from "@/lib/og"
import { artDirection, categories, promptText, prompts, shareText, siteUrl } from "@/lib/prompts.mjs"

export const metadata: Metadata = {
  title: "Prompts",
  description: "Copy-paste prompts that make an AI agent build a 3D scene with Motion SDK: product shots, charts, games, generative art, physics, worlds, motion graphics and slides. Every prompt shares one art direction and has a verified reference scene you can play.",
  alternates: { canonical: "/prompts" },
  openGraph: openGraphFor({ url: "/prompts", title: "Prompts · Motion SDK" }),
  twitter: twitterFor({ title: "Prompts · Motion SDK" }),
}

const github = "https://github.com/brainfish-ai/motion/blob/main/examples/ts/prompts"

// The poster's letterbox matches the scene's background (bone or ink), read
// from the serialized scene that scripts/prepare.mjs writes before the build.
function stageTone(id: string): string {
  try {
    const scene = JSON.parse(readFileSync(join(process.cwd(), "public/prompts", `${id}.json`), "utf8"))
    const solid = scene?.environment?.background?.solid
    return typeof solid === "string" ? solid : "#0e0e0c"
  } catch { return "#0e0e0c" }
}

export default function PromptsPage() {
  const items: PromptItem[] = prompts.map((p, i) => ({
    id: p.id,
    index: i + 1,
    category: p.category,
    title: p.title,
    summary: p.summary,
    result: p.result,
    features: p.features,
    aspect: p.aspect,
    tone: stageTone(p.id),
    interactive: p.interactive ?? null,
    text: promptText(p),
    poster: `/renders/prompts/${p.id}.webp`,
    scene: `/prompts/${p.id}.json`,
    source: `${github}/${p.id}.ts`,
    share: `https://x.com/intent/post?text=${encodeURIComponent(shareText(p))}&url=${encodeURIComponent(`${siteUrl}/prompts#${p.id}`)}`,
  }))
  return <main id="main-content" className="home prompts">
    <section className="prompts-hero" aria-labelledby="prompts-title">
      <p className="prompts-kicker"><span className="prompts-mark" aria-hidden="true" />Prompt library <span aria-hidden="true">/</span> {prompts.length} prompts <span aria-hidden="true">/</span> {categories.length} categories</p>
      <h1 id="prompts-title">Prompts that build scenes worth sharing.</h1>
      <div className="prompts-intro">
        <p>Copy a prompt, paste it into your agent (Claude, ChatGPT, Cursor, anything that writes code), and it builds the scene as typed TypeScript with <code>@motion-sdk/scene</code>. Every prompt carries the same art direction: a brand palette for type and graphics, and real-world colour for anything that exists in the world, so the results look designed, not generated.</p>
        <ol className="prompts-steps">
          <li><span>01</span>Pick a scene and press play to see the reference.</li>
          <li><span>02</span>Copy the prompt into your agent.</li>
          <li><span>03</span>It type-checks, validates and renders stills to check its own work.</li>
        </ol>
      </div>
      <div className="prompts-art">
        <div className="prompts-palettes">
          <section aria-labelledby="pal-brand">
            <h2 id="pal-brand" className="prompts-palette-title">Brand palette <span>type, slides, data, UI</span></h2>
            <ul className="prompts-swatches" aria-label="Brand palette">
              {artDirection.palette.map((c) => <li key={c.hex}><span className="prompts-swatch" style={{ background: c.hex }} aria-hidden="true" /><span className="prompts-swatch-name">{c.name}</span><code>{c.hex}</code></li>)}
            </ul>
          </section>
          <section aria-labelledby="pal-real">
            <h2 id="pal-real" className="prompts-palette-title">Real-world materials <span>products, terrain, water, sky, props</span></h2>
            <ul className="prompts-swatches" aria-label="Real-world material colours">
              {artDirection.materials.map((c) => <li key={c.hex}><span className="prompts-swatch" style={{ background: c.hex }} aria-hidden="true" /><span className="prompts-swatch-name">{c.name}</span><code>{c.hex}</code></li>)}
            </ul>
          </section>
        </div>
        <details className="prompts-direction">
          <summary>Read the shared art direction</summary>
          <pre tabIndex={0}>{artDirection.text}</pre>
        </details>
      </div>
    </section>
    <PromptLibrary categories={categories} prompts={items} />
  </main>
}
