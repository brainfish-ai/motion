import type { Metadata } from "next"
import Link from "next/link"
import { highlight } from "fumadocs-core/highlight"
import { CodeEditor } from "@/components/code-editor"
import { CopyButton } from "@/components/copy-button"
import { TsExample } from "@/components/ts-example"
import { Render } from "@/components/learn"
import * as s from "@/lib/start.mjs"

const site = "https://motionsdk.dev"
const themes = { light: "github-light-default", dark: "github-dark-default" } as const

export const metadata: Metadata = {
  title: s.startTitle,
  description: s.startDescription,
  alternates: { canonical: "/start" },
  openGraph: {
    type: "article",
    url: "/start",
    title: s.startTitle,
    description: s.startDescription,
    images: [{ url: "/og/start.png", width: 1200, height: 630, alt: "Motion SDK: your first 3D scene in 5 minutes" }],
  },
  twitter: { card: "summary_large_image", site: "@usemotionsdk", title: s.startTitle, description: s.startDescription, images: ["/og/start.png"] },
}

async function Code({ code, lang, title }: { code: string; lang: string; title: string }) {
  const out = await highlight(code, { lang, themes, defaultColor: false })
  return <div className="my-4"><CodeEditor code={code} title={title} lang={lang}>{out}</CodeEditor></div>
}

function Step({ n, id, title, children }: { n: number; id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-border py-10">
      <h2 className="flex items-baseline gap-3 text-[22px] font-medium tracking-[-0.02em]">
        <span className="font-mono text-[13px] text-subtle">{String(n).padStart(2, "0")}</span>
        <a href={`#${id}`} className="hover:underline hover:underline-offset-4">{title}</a>
      </h2>
      <div className="mt-4 space-y-4 text-[15px] leading-[1.7] text-foreground/80 [&_a]:underline [&_a]:underline-offset-4 [&_code]:font-mono [&_code]:text-[13px]">{children}</div>
    </section>
  )
}

export default function StartPage() {
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: s.startTitle,
      description: s.startDescription,
      image: `${site}/og/start.png`,
      totalTime: "PT5M",
      tool: ["Node.js 24", "Rust (cargo)", "motion-sdk CLI"].map((name) => ({ "@type": "HowToTool", name })),
      step: s.steps.map((x, i) => ({ "@type": "HowToStep", position: i + 1, name: x.name, text: x.text, url: `${site}/start#${x.id}` })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Motion SDK", item: site },
        { "@type": "ListItem", position: 2, name: "Start", item: `${site}/start` },
      ],
    },
  ]
  return <main id="main-content" className="mx-auto w-full max-w-3xl px-6 pt-16 pb-24 sm:px-10">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
    <header className="pb-10">
      <p className="font-mono text-[13px] text-subtle">5-minute start</p>
      <h1 className="mt-3 text-[clamp(34px,5vw,52px)] leading-[1.08] font-medium tracking-[-0.05em] text-balance">Your first 3D scene, in five minutes.</h1>
      <p className="mt-5 text-[17px] leading-[1.65] text-foreground/70">Install the packages from npm, write a typed scene, render it to a PNG and an MP4 with no browser, play it in a page, then hand the next one to your agent. Every command below was run as written in a fresh project.</p>
      <p className="mt-4 text-[15px] leading-[1.65] text-foreground/70">You need Node 24 for the scene and Rust (<code className="font-mono text-[13px]">cargo</code>) for the CLI. Rendering needs a GPU, or Mesa&apos;s software Vulkan driver (<code className="font-mono text-[13px]">mesa-vulkan-drivers</code> on Ubuntu).</p>
      <div className="mt-6"><Render src="/learn/start.jpg" video="/learn/start.mp4" alt="A glossy blue orb bouncing above a dark floor, rendered by the scene on this page" caption="What you will have at the end of step 4: a looping 4-second bounce, rendered headless." /></div>
    </header>

    <Step n={1} id="install" title="Install the packages">
      <p>The TypeScript packages are on npm. TypeScript and <code>tsx</code> check and run your scene file.</p>
      <Code code={s.install} lang="bash" title="Terminal" />
      <p>Add a <code>tsconfig.json</code>:</p>
      <Code code={s.tsconfig} lang="json" title="tsconfig.json" />
    </Step>

    <Step n={2} id="scene" title="Write a scene">
      <p>Save this as <code>scene.ts</code>. It has a camera that orbits, a light rig, two materials, two nodes and one keyframed track. Times are in seconds, and the timeline loops.</p>
      <TsExample file="learn/start.ts" />
    </Step>

    <Step n={3} id="build" title="Check and build it">
      <p><code>tsc</code> catches a misspelled property or preset before anything runs. Then <code>tsx</code> runs the file and writes the scene document as JSON.</p>
      <Code code={s.build} lang="bash" title="Terminal" />
      <p>Both run quietly when they succeed. The npm packages ship TypeScript source, so use <code>tsx</code> (or a bundler) rather than plain <code>node</code>.</p>
    </Step>

    <Step n={4} id="render" title="Render a frame and a video">
      <p>The CLI builds from the repository with Cargo (it needs a recent Rust, 1.90 or newer). There is no prebuilt binary yet, so the first install compiles it.</p>
      <Code code={s.cli} lang="bash" title="Terminal" />
      <Code code={s.cliOutput} lang="text" title="Output" />
      <p><code>validate</code> checks the document with the engine&apos;s own validator, <code>-t 1.2</code> renders one frame at 1.2 seconds, and <code>--preset x_16x9</code> exports the whole loop as MP4. Rendering the same scene again gives the same pixels. See <Link href="/docs/learn/render-3d-video-headless">rendering video headless in CI</Link>.</p>
    </Step>

    <Step n={5} id="browser" title="Play it in the browser">
      <p>The same scene plays in a page with <code>createPlayer</code>, on WebGPU or, when that isn&apos;t available, WebGL2. Add these two files next to <code>scene.ts</code>:</p>
      <Code code={s.html} lang="html" title="index.html" />
      <Code code={s.main} lang="ts" title="main.ts" />
      <Code code={s.browser} lang="bash" title="Terminal" />
      <p>Open the address Vite prints. The first load fetches the renderer bundle (about 270 kB compressed for the WebGPU player). More in <Link href="/docs/learn/one-renderer-webgpu-webgl2-native">one renderer for WebGPU, WebGL2 and native</Link>.</p>
    </Step>

    <Step n={6} id="agent" title="Have your agent do it">
      <p>Give your agent the skill, or connect the MCP server, then describe what should move. The agent writes the scene, runs the same checks you just ran, renders a frame and looks at it.</p>
      <Code code={s.skills} lang="bash" title="Install the skill" />
      <Code code={s.mcp} lang="bash" title="Or connect the MCP server (Claude Code)" />
      <div className="my-4 overflow-hidden rounded-lg border border-border">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-[13px] text-subtle"><span>Try this prompt</span><CopyButton text={s.prompt} /></div>
        <pre className="whitespace-pre-wrap bg-card p-5 font-mono text-[13px] leading-[1.8] [overflow-wrap:anywhere]">{s.prompt}</pre>
      </div>
      <p>Cursor, Codex and ChatGPT desktop connect to the same server; <Link href="/docs/learn/mcp-3d-claude-chatgpt">the MCP guide</Link> has each setup, and <Link href="/docs/learn/ai-agent-3d-product-scene">the product-scene tutorial</Link> walks through a full agent session with its real output.</p>
    </Step>

    <section className="border-t border-border pt-10">
      <h2 className="text-[22px] font-medium tracking-[-0.02em]">Where next</h2>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {[
          ["/docs/learn", "Learn", "Tutorials and explainers with tested code."],
          ["/prompts", "Prompts", "Copy-paste prompts with a playable reference scene."],
          ["/demos", "Demos", "Play the live scenes in your browser."],
          ["/docs", "Documentation", "Concepts, features and the full reference."],
        ].map(([href, name, text]) => <li key={href}><Link href={href} className="block rounded-lg border border-border p-4 hover:bg-card"><strong className="block text-[15px] font-medium">{name}</strong><span className="text-[13px] text-subtle">{text}</span></Link></li>)}
      </ul>
    </section>
  </main>
}
