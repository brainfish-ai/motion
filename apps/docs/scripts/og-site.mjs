// Open Graph images (1200x630 JPEG) for the site default and every /demos/<id>
// page, in the same style as og-learn.mjs: near-black, Geist, the demo's own
// render (its poster in public/renders/demos/) on the right. Output goes to
// public/og/default.jpg and public/og/demos/<id>.jpg. Run with
// `node scripts/og-site.mjs` after changing lib/demos.mjs, or
// `node scripts/og-site.mjs <id>...` to write only those demos' cards. Set
// OG_CHROME to a Chrome binary if Playwright's browser is not installed.
import { mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { chromium } from "@playwright/test"
import { docsRoot } from "../lib/schema.mjs"
import { demos } from "../lib/demos.mjs"

const publicDir = path.join(docsRoot, "public")
const fontDir = path.join(docsRoot, "../../node_modules/geist/dist/fonts/geist-sans")
const font = (file) => `data:font/ttf;base64,${readFileSync(path.join(fontDir, file)).toString("base64")}`
const mono = `data:font/ttf;base64,${readFileSync(path.join(docsRoot, "../../node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf")).toString("base64")}`
const mimes = { ".webp": "image/webp", ".gif": "image/gif", ".png": "image/png", ".jpg": "image/jpeg" }

const only = process.argv.slice(2)
const unknown = only.filter((id) => !demos.some((d) => d.id === id))
if (unknown.length) throw new Error(`no demo with id ${unknown.join(", ")}`)
const cards = only.length ? [] : [{ file: "default.jpg", eyebrow: "Agent-first motion graphics", title: "A library of motion for agents.", poster: "/renders/demos/tokyo-after-dark.webp" }]
for (const d of demos) if (!only.length || only.includes(d.id)) cards.push({ file: `demos/${d.id}.jpg`, eyebrow: `${d.video ? "Film" : "Live demo"} · ${d.category}`, title: d.title, poster: d.poster })

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;")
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
h1{font-size:${title.length > 30 ? 52 : 64}px;line-height:1.08;font-weight:500;letter-spacing:-.045em;text-wrap:balance}
.url{font-family:M;font-size:20px;color:#8f8f8f}
.r{width:560px;height:315px;align-self:center;margin:0 48px 0 24px;flex:none;border:1px solid #2e2e2e;border-radius:10px;overflow:hidden;background:#000;position:relative}
.r img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
</style></head><body><div class="l"><div class="mark"><svg viewBox="0 0 26 16" width="38" height="24"><defs><linearGradient id="t"><stop offset="0" stop-color="#ededed" stop-opacity="0"/><stop offset="1" stop-color="#ededed" stop-opacity=".55"/></linearGradient></defs><path d="M1 8 18 2.6v10.8Z" fill="url(#t)"/><circle cx="19" cy="8" r="5.5" fill="#ededed"/></svg><span>motion<span> sdk</span></span></div>
<div><div class="e">${esc(eyebrow)}</div><h1>${esc(title)}</h1></div><div class="url">motionsdk.dev</div></div>
<div class="r"><img src="${stillUri}"></div></body></html>`

const browser = await chromium.launch(process.env.OG_CHROME ? { executablePath: process.env.OG_CHROME, args: ["--no-sandbox"] } : {})
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
for (const c of cards) {
  const buf = readFileSync(path.join(publicDir, c.poster))
  await page.setContent(html({ ...c, stillUri: `data:${mimes[path.extname(c.poster)]};base64,${buf.toString("base64")}` }))
  await page.evaluate(async () => { await Promise.all([document.fonts.load("500 20px G"), document.fonts.load("20px M")]); await document.fonts.ready })
  const out = path.join(publicDir, "og", c.file)
  mkdirSync(path.dirname(out), { recursive: true })
  await page.screenshot({ path: out, type: "jpeg", quality: 90 })
  console.log("og:", c.file)
}
await browser.close()
