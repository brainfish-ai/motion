// Playwright runner: each (engine, backend, scene) config in a fresh page, N runs, raw results to results/raw-<ts>.jsonl.
//   node run.mjs [--runs 3] [--only substring[,substring]] [--backends webgpu,webgl2] [--out results/raw.jsonl] [--gpu 1]
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = Number(arg("runs", 3)), ONLY = arg("only", "").split(","), BACKENDS = arg("backends", "webgpu,webgl2").split(",");
const FRAMES = arg("frames", "180"), MAXMS = arg("maxms", "8000"), WARM = arg("warm", "30");
mkdirSync("results", { recursive: true });
const OUT = arg("out", `results/raw-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);

const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json" };
const root = resolve("dist");
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const p = path === "/gpu-info.html" ? resolve("gpu-info.html") : join(root, path); // the adapter probe lives beside dist/
  if ((!p.startsWith(root) && path !== "/gpu-info.html") || !existsSync(p) || statSync(p).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream", "cache-control": "no-store" });
  res.end(readFileSync(p));
}).listen(0);
const port = server.address().port;

// Same flags as apps/playground/playwright.config.ts (SwiftShader), plus uncapped frame rate and precise heap numbers.
const common = ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--enable-precise-memory-info"];
// --gpu: real GPU (no SwiftShader flags). Optional --channel chrome|chromium|msedge, --headed 1.
const GPU = !!arg("gpu"), CHANNEL = arg("channel", GPU ? "chrome" : undefined), HEADED = !!arg("headed");
const gpuCommon = ["--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit", "--enable-precise-memory-info"];
const launchOpts = (b) => ({ args: ARGS[b], ...(CHANNEL ? { channel: CHANNEL } : {}), headless: !HEADED });
const ARGS = GPU ? { webgpu: [...gpuCommon, "--enable-unsafe-webgpu", "--enable-webgpu-developer-features"], webgl2: gpuCommon } : {
  webgpu: [...common, "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"],
  webgl2: common,
};

export const MATRIX = [];
const add = (scene, extra, engines = ["motion", "three"]) => engines.forEach((engine) => MATRIX.push({ engine, scene, ...extra }));
for (const n of [1000, 10000, 50000]) add("cubes-instanced", { n });
for (const n of [1000, 10000]) add("cubes-separate", { n });
add("pbr", {});
for (const n of [500, 2000]) { add("vector", { n }, ["motion"]); add("vector", { n, mode: "naive" }, ["three"]); add("vector", { n, mode: "merged" }, ["three"]); }
for (const n of [1, 20]) add("crowd", { n });
for (const k of [100, 1000]) { add("wall", { k, mode: "patch" }, ["motion"]); add("wall", { k, mode: "overrides" }, ["motion"]); add("wall", { k, mode: "mutate" }, ["three"]); add("wall", { k, mode: "json" }, ["three"]); }

// Diagnostic configs (run with --diag): MSAA off and no environment reflections.
if (arg("diag")) {
  MATRIX.length = 0;
  for (const n of [1000, 10000]) { add("cubes-instanced", { n, msaa: 1 }); add("cubes-instanced", { n, msaa: 1, refl: "none" }, ["motion"]); }
  add("pbr", { msaa: 1 });
  add("empty", {}); add("empty", { msaa: 1 });
}
const DIST = arg("dist", ""); // e.g. "diag-" to use dist/diag-webgl and dist/diag-webgpu
const key = (c) => [c.engine, c.scene, c.n ?? "", c.k ?? "", c.mode ?? "", ...(c.msaa ? [`msaa${c.msaa}`] : []), ...(c.refl ? [`refl-${c.refl}`] : [])].join("|");
const cfgs = MATRIX.filter((c) => ONLY.some((o) => key(c).includes(o)));
console.log(`${cfgs.length} configs x ${BACKENDS.length} backends x ${RUNS} runs -> ${OUT}`);

// --resume: skip (backend, run, config) rows that already succeeded in OUT.
const done = new Set(arg("resume") && existsSync(OUT) ? readFileSync(OUT, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse).filter((r) => r.frameMs).map((r) => `${r.backendRequested}#${r.run}#${key(r)}`) : []);
for (const backend of BACKENDS) {
  if (GPU) { // verify the renderer is a real GPU before benchmarking
    const b0 = await chromium.launch(launchOpts(backend)); const pg = await b0.newPage();
    await pg.goto(`http://localhost:${port}/gpu-info.html`); await pg.waitForFunction(() => window.__gpuInfo, null, { timeout: 30000 });
    const info = await pg.evaluate(() => window.__gpuInfo); await b0.close();
    console.log(`[gpu-info ${backend}] ${JSON.stringify(info)}`);
    appendFileSync(OUT, JSON.stringify({ gpuInfo: info, backendRequested: backend }) + "\n");
    const txt = JSON.stringify(info);
    if (/swiftshader|llvmpipe|software|microsoft basic/i.test(txt) || (backend === "webgpu" ? !info.webgpu : !info.webgl)) { console.log(`ABORT ${backend}: not a real GPU`); continue; }
  }
  let browser = await chromium.launch(GPU ? launchOpts(backend) : { args: ARGS[backend] });
  for (let run = 1; run <= RUNS; run++) for (const c of cfgs) {
    if (done.has(`${backend}#${run}#${key(c)}`)) continue;
    if (!browser.isConnected()) { console.log("  browser died; relaunching"); browser = await chromium.launch(GPU ? launchOpts(backend) : { args: ARGS[backend] }); }
    const dir = DIST + (c.engine === "three" && backend === "webgpu" ? "webgpu" : "webgl");
    const q = new URLSearchParams({ backend, ...(arg("shots") ? { shot: "1" } : {}), frames: FRAMES, maxms: MAXMS, warm: WARM, ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, String(v)])) });
    const url = `http://localhost:${port}/${dir}/${c.engine}.html?${q}`;
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Performance.enable");
    await page.exposeFunction("cdpMetrics", async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value])));
    const logs = [];
    page.on("console", (m) => m.type() === "error" && logs.push(m.text()));
    page.on("pageerror", (e) => logs.push(String(e)));
    let res, tGoto = 0;
    const t0 = Date.now();
    try {
      await page.goto(url, { waitUntil: "commit" });
      tGoto = Date.now() - t0;
      await page.waitForFunction(() => window.__result, null, { timeout: 180_000, polling: 250 });
      res = await page.evaluate(() => window.__result);
      if (arg("shots")) {
        mkdirSync("previews", { recursive: true });
        const d = await page.evaluate(() => window.__shot);
        if (d) writeFileSync(`previews/${backend}-${key(c).replace(/\|/g, "_")}.jpg`, Buffer.from(d.split(",")[1], "base64"));
      }
    } catch (e) { res = { error: String(e).slice(0, 300) }; }
    const row = { ...c, backendRequested: backend, run, wallSec: (Date.now() - t0) / 1000, gotoSec: tGoto / 1000, ...res, consoleErrors: logs.slice(0, 3) };
    appendFileSync(OUT, JSON.stringify(row) + "\n");
    const f = res.frameMs ? `frame p50 ${res.frameMs.median.toFixed(1)} p95 ${res.frameMs.p95.toFixed(1)} js ${res.jsMs.median.toFixed(2)} ttff ${res.ttffMs?.toFixed(0)} draws ${res.drawCalls} (${res.backend})` : `ERROR ${res.error?.slice(0, 200)} ${logs[0] ?? ""}`;
    console.log(`[${backend} r${run}] ${key(c)}: ${f}`);
    const tc = Date.now(); await ctx.close().catch(() => {}); row.closeSec = (Date.now() - tc) / 1000; if (row.closeSec > 2) console.log(`  close took ${row.closeSec}s`);
  }
  await browser.close();
}
server.close();
