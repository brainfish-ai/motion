#!/usr/bin/env node
// Measure the browser bundles against size-budget.json and size-limit.json.
//
//   node scripts/size-report.mjs [--strict] [--json out.json]
//
// Run after scripts/build-wasm.sh. Prints a markdown table (also appended to
// $GITHUB_STEP_SUMMARY in CI). size-budget.json holds the targets: an entry
// over its target is a warning (--strict makes it a failure). size-limit.json
// holds hard caps just above today's sizes, so gains stay locked in: an entry
// over its cap always fails. Lower a cap when a bundle shrinks.
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "esbuild";

const root = new URL("..", import.meta.url).pathname;
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const budget = JSON.parse(readFileSync(join(root, "size-budget.json"), "utf8"));
const caps = JSON.parse(readFileSync(join(root, "size-limit.json"), "utf8"));

const gz = (b) => gzipSync(b, { level: 9 }).length;
const br = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const sizes = (b) => ({ raw: b.length, gzip: gz(b), brotli: br(b) });

const measured = {};
const wasm = (bundle) => join(root, "packages/core/wasm", bundle, "motion_sdk_bg.wasm");
for (const [key, bundle] of [
  ["@motion-sdk/core (wasm, webgpu, brotli)", "webgpu"],
  ["@motion-sdk/core (wasm, webgpu authoring, brotli, lazy)", "webgpu-authoring"],
  ["@motion-sdk/core (wasm, webgl2 fallback, brotli, lazy)", "webgl"],
  ["@motion-sdk/core/xr (wasm, webgpu xr, brotli, opt-in)", "webgpu-xr"],
  ["@motion-sdk/core/xr (wasm, webgl2 xr, brotli, opt-in)", "webgl-xr"],
  ["@motion-sdk/core (wasm, webgpu splats, brotli, opt-in)", "webgpu-splat"],
  ["@motion-sdk/core (wasm, webgl2 splats, brotli, opt-in)", "webgl-splat"],
  ["@motion-sdk/core (wasm, webgpu physics, brotli, opt-in)", "webgpu-physics"],
  ["@motion-sdk/core (wasm, webgl2 physics, brotli, opt-in)", "webgl-physics"],
  ["@motion-sdk/core (wasm, webgpu outdoor, brotli, opt-in)", "webgpu-outdoor"],
  ["@motion-sdk/core (wasm, webgl2 outdoor, brotli, opt-in)", "webgl-outdoor"],
  ["@motion-sdk/core (wasm, webgpu motion-blur, brotli, opt-in)", "webgpu-motion-blur"],
  ["@motion-sdk/core (wasm, webgl2 motion-blur, brotli, opt-in)", "webgl-motion-blur"],
  ["@motion-sdk/core (wasm, webgpu print, brotli, opt-in)", "webgpu-print"],
  ["@motion-sdk/core (wasm, webgl2 print, brotli, opt-in)", "webgl-print"],
  ["@motion-sdk/core/fur (wasm, webgpu fur, brotli, opt-in)", "webgpu-fur"],
  ["@motion-sdk/core/fur (wasm, webgl2 fur, brotli, opt-in)", "webgl-fur"],
  ["@motion-sdk/core/controlnet (wasm, webgpu controlnet, brotli, opt-in)", "webgpu-controlnet"],
  ["@motion-sdk/core/controlnet (wasm, webgl2 controlnet, brotli, opt-in)", "webgl-controlnet"],
  ["@motion-sdk/core/path-trace (wasm, cpu path tracer, brotli, opt-in)", "path-trace"],
  ["@motion-sdk/core/physics (wasm, live physics, brotli, opt-in)", "live"],
]) {
  if (existsSync(wasm(bundle))) measured[key] = sizes(readFileSync(wasm(bundle)));
}

// A whole game page built by Studio (apps/studio/scripts/build-game.mjs):
// everything a WebGPU browser downloads, each file compressed on its own.
const game = join(root, "apps/studio/dist-game/size.json");
if (existsSync(game)) measured["studio game (street tennis web page, webgpu, brotli)"] = JSON.parse(readFileSync(game, "utf8")).webgpu;

// The JS a WebGPU page loads: the minified loader plus the WebGPU glue chunk.
if (existsSync(wasm("webgpu"))) {
  const out = mkdtempSync(join(tmpdir(), "motion-size-"));
  try {
    const { metafile } = await build({
      entryPoints: [join(root, "packages/core/src/index.ts")],
      bundle: true,
      splitting: true,
      format: "esm",
      minify: true,
      target: "es2022",
      outdir: out,
      loader: { ".wasm": "file" },
      logLevel: "error",
      metafile: true,
    });
    const entry = readFileSync(join(out, "index.js"));
    // A default WebGPU page loads the lean player's glue; every opt-in webgpu-*
    // glue chunk looks alike, so pick it by its source file.
    const glue = Object.entries(metafile.outputs).find(([, o]) =>
      Object.keys(o.inputs).some((i) => i.endsWith("wasm/webgpu/motion_sdk.js")),
    );
    const webgpuGlue = glue ? readFileSync(resolve(glue[0])) : Buffer.alloc(0);
    measured["@motion-sdk/core (loader js, gzip)"] = sizes(entry);
    measured["@motion-sdk/core (js, gzip)"] = sizes(Buffer.concat([entry, webgpuGlue]));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const metric = (key) => (key.includes("brotli") ? "brotli" : key.includes("gzip") ? "gzip" : "raw");
const kb = (n) => `${(n / 1000).toFixed(1)} kB`;
const rows = [];
let over = 0;
let overCap = 0;
const keys = [...new Set([...Object.keys(budget), ...Object.keys(measured)])];
for (const key of keys) {
  const m = measured[key];
  const limit = budget[key];
  let status = "-";
  const cap = caps[key];
  if (m && cap && m[metric(key)] > cap) {
    overCap++;
    console.log(`::error title=size limit::${key}: ${kb(m[metric(key)])} > ${kb(cap)} cap (size-limit.json)`);
  }
  if (m && limit) {
    const value = m[metric(key)];
    status = value <= limit ? "ok" : `over by ${kb(value - limit)}`;
    if (value > limit) {
      over++;
      console.log(`::warning title=size budget::${key}: ${kb(value)} > ${kb(limit)}`);
    }
  } else if (!m) status = "not built yet";
  rows.push(
    `| ${key} | ${m ? kb(m.raw) : "-"} | ${m ? kb(m.gzip) : "-"} | ${m ? kb(m.brotli) : "-"} | ${limit ? kb(limit) : "-"} | ${cap ? kb(cap) : "-"} | ${status} |`,
  );
}
const table = [
  "### Bundle sizes",
  "",
  "| Artifact | Raw | Gzip | Brotli | Budget | Cap | Status |",
  "| --- | ---: | ---: | ---: | ---: | ---: | --- |",
  ...rows,
  "",
  "Budgets (size-budget.json, targets) and caps (size-limit.json, CI fails over them) apply to the compression named in the artifact.",
  "",
].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ budget, caps, measured }, null, 2) + "\n");
if (overCap) {
  console.error(`${overCap} artifact(s) over their size-limit.json cap`);
  process.exit(1);
}
if (strict && over) {
  console.error(`${over} artifact(s) over budget`);
  process.exit(1);
}
