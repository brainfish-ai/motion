// Transferred bundle size for a minimal app (one lit spinning cube): load each
// min page in Chromium, record every JS/wasm response it fetches, brotli (q11)
// and gzip (9) each file. Writes results/bundle.json.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";

const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
const root = resolve("dist");
const server = createServer((req, res) => {
  const p = join(root, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(root) || !existsSync(p) || statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" });
  res.end(readFileSync(p));
}).listen(0);
const port = server.address().port;
const br = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length;
const gz = (b) => gzipSync(b, { level: 9 }).length;
const sw = ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"];
const gpu = [...sw, "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"];
const cases = [
  ["motion (WebGPU, lean player)", "min-webgl/min-motion.html?backend=webgpu", gpu],
  ["motion (WebGL2 fallback)", "min-webgl/min-motion.html?backend=webgl2", sw],
  ["three WebGLRenderer (classic)", "min-webgl/min-three.html", sw],
  ["three WebGPURenderer (three/webgpu)", "min-webgpu/min-three.html", gpu],
];
const out = [];
for (const [name, path, args] of cases) {
  const browser = await chromium.launch({ args });
  const page = await browser.newPage();
  const files = new Set();
  page.on("response", (r) => { const u = new URL(r.url()); if (/\.(js|wasm)$/.test(u.pathname)) files.add(u.pathname); });
  await page.goto(`http://localhost:${port}/${path}`);
  await page.waitForFunction(() => window.__ready, null, { timeout: 120000 });
  await page.waitForTimeout(500);
  const rows = [...files].map((f) => { const b = readFileSync(join(root, f)); return { file: f, raw: b.length, gzip: gz(b), brotli: br(b) }; });
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  out.push({ name, path, files: rows, raw: sum("raw"), gzip: sum("gzip"), brotli: sum("brotli") });
  console.log(`${name}: ${(sum("brotli") / 1024).toFixed(1)} KiB brotli (${rows.length} files, raw ${(sum("raw") / 1024).toFixed(0)} KiB)`);
  await browser.close();
}
// Motion's authoring bundle (loaded instead of the lean player for SVG, rigging, prefabs, 2D motion graphics).
const auth = readdirSync(join(root, "webgl/assets")).map((f) => join(root, "webgl/assets", f)).filter((f) => f.endsWith(".wasm"))
  .map((f) => ({ file: f.slice(root.length), raw: statSync(f).size, brotli: br(readFileSync(f)) })).sort((a, b) => a.raw - b.raw);
writeFileSync("results/bundle.json", JSON.stringify({ cases: out, motionWasmBundles: auth }, null, 1));
console.log("wasm bundles (lean, authoring, webgl):", auth.map((a) => `${(a.brotli / 1024).toFixed(1)} KiB`).join(", "));
server.close();
