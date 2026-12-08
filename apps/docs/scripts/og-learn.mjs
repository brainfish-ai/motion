// Open Graph images (1200x630) for the Learn articles and /start, in the site's
// style: near-black, Geist, the article's own render on the right. Output goes
// to public/og/. Run with `node scripts/og-learn.mjs` after render-learn.mjs.
import { mkdirSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { chromium } from "@playwright/test"
import { frontmatter } from "../lib/markdown.mjs"
import { docsRoot } from "../lib/schema.mjs"

const learnDir = path.join(docsRoot, "content/docs/learn")
const publicDir = path.join(docsRoot, "public")
const fontDir = path.join(docsRoot, "../../node_modules/geist/dist/fonts/geist-sans")
const font = (file) => `data:font/ttf;base64,${readFileSync(path.join(fontDir, file)).toString("base64")}`
const mono = `data:font/ttf;base64,${readFileSync(path.join(docsRoot, "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf")).toString("base64")}`

// The render each article shows (a still in public/learn/).
const image = {
  "ai-agent-3d-product-scene": "product-scene",
  "render-3d-video-headless": "ci-loop",
  "blender-to-motion-sdk": "blender-mug",
  "mcp-3d-claude-chatgpt": "mcp-render-still",
  "physics-and-gaussian-splats": "splat-hut",
  "llm-3d-scene-generation": "product-scene",
  "deterministic-3d-rendering": "native-vs-webgl2",
  "one-renderer-webgpu-webgl2-native": "ci-loop",
  "motion-sdk-vs-threejs-vs-blender": "physics-dominoes",
  index: "ci-loop",
}

const cards = [{ file: "start.png", eyebrow: "5-minute start", title: "Your first 3D scene, in five minutes.", still: "start.jpg" }]
for (const f of readdirSync(learnDir).filter((f) => f.endsWith(".mdx"))) {
  const slug = f.replace(/\.mdx$/, "")
  const { data } = frontmatter(readFileSync(path.join(learnDir, f), "utf8"))
  cards.push({
    file: `learn/${slug}.png`,
    eyebrow: slug === "index" ? "Learn" : data.kind === "tutorial" ? "Tutorial" : "Explainer",
    title: slug === "index" ? "AI-generated 3D scenes and video, in depth." : data.title,
    still: `learn/${image[slug] ?? "ci-loop"}.${image[slug] === "mcp-render-still" ? "png" : "jpg"}`,
  })
}

const html = ({ eyebrow, title, stillUri }) => `<!doctype html><html><head><style>
@font-face{font-family:G;font-weight:400;src:url(${font("Geist-Regular.ttf")})}
@font-face{font-family:G;font-weight:500;src:url(${font("Geist-Medium.ttf")})}
@font-face{font-family:M;src:url(${mono})}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:#0a0a0a;color:#ededed;font-family:G;display:flex;overflow:hidden}
.l{flex:1;padding:64px 0 56px 64px;display:flex;flex-direction:column;justify-content:space-between;min-width:0}
.mark{display:flex;align-items:center;gap:10px;font-size:26px;font-weight:500;letter-spacing:-.025em}
.mark span span{color:#8f8f8f}
.e{font-family:M;font-size:20px;color:#8f8f8f;margin-bottom:22px}
h1{font-size:${title.length > 48 ? 52 : 60}px;line-height:1.08;font-weight:500;letter-spacing:-.045em;text-wrap:balance}
.url{font-family:M;font-size:20px;color:#8f8f8f}
.r{width:520px;height:292px;align-self:center;margin:0 56px 0 24px;flex:none;border:1px solid #2e2e2e;border-radius:10px;overflow:hidden;background:#000;position:relative}
.r img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
</style></head><body><div class="l"><div class="mark"><svg viewBox="0 0 26 16" width="38" height="24"><defs><linearGradient id="t"><stop offset="0" stop-color="#ededed" stop-opacity="0"/><stop offset="1" stop-color="#ededed" stop-opacity=".55"/></linearGradient></defs><path d="M1 8 18 2.6v10.8Z" fill="url(#t)"/><circle cx="19" cy="8" r="5.5" fill="#ededed"/></svg><span>motion<span> sdk</span></span></div>
<div><div class="e">${eyebrow}</div><h1>${title.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</h1></div><div class="url">motionsdk.dev</div></div>
<div class="r"><img src="${stillUri}"></div></body></html>`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
for (const c of cards) {
  const buf = readFileSync(path.join(publicDir, c.still.startsWith("learn/") ? c.still : `learn/${c.still}`))
  const mime = c.still.endsWith(".png") ? "image/png" : "image/jpeg"
  await page.setContent(html({ ...c, stillUri: `data:${mime};base64,${buf.toString("base64")}` }))
  await page.evaluate(async () => { await Promise.all([document.fonts.load("500 20px G"), document.fonts.load("20px M")]); await document.fonts.ready })
  const out = path.join(publicDir, "og", c.file)
  mkdirSync(path.dirname(out), { recursive: true })
  await page.screenshot({ path: out })
  console.log("og:", c.file)
}
await browser.close()
