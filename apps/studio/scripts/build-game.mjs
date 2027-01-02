#!/usr/bin/env node
// Build a seeded game project into a static web page: the project's scene,
// compiled by Studio's own compiler, and its own scripts on @motion-sdk/game.
//
//   node scripts/build-game.mjs [project] [--out dir]
//
// Needs Node 22.18+ and the webgpu, webgl and live bundles
// (scripts/build-wasm.sh webgpu webgl live). Writes size.json next to the page:
// what a WebGPU browser downloads, each file compressed on its own as a server
// would send it. The WebGL 2 fallback is only fetched without WebGPU.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build, createServer } from "vite";

import { onlyBundles } from "../vite-bundles.ts";

const studio = fileURLToPath(new URL("..", import.meta.url));
const core = resolve(studio, "../../packages/core/src");
const args = process.argv.slice(2);
const outFlag = args.indexOf("--out");
const out = resolve(outFlag >= 0 ? args.splice(outFlag, 2)[1] : join(studio, "dist-game"));
const id = args[0] ?? "street-tennis";
const stage = join(studio, "node_modules/.cache/game-build", id);

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, "project"), { recursive: true });

/** The project's document and its scene, through the same code Studio runs. */
async function compileProject() {
  const server = await createServer({
    configFile: false,
    root: studio,
    logLevel: "error",
    cacheDir: join(stage, "vite"),
    appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const load = (path) => server.ssrLoadModule(path);
    const { loadSeed } = await load("/src/engine/seeds.ts");
    const { compileScene, emptyLibrary } = await load("/src/viewport3d/compile.ts");
    const { isGame } = await load("/src/play/scripts.ts");
    const seed = loadSeed(id);
    if (!seed) throw new Error(`there is no seeded project "${id}"`);
    const doc = seed.document;
    if (!isGame(doc)) throw new Error(`"${id}" is not a game: its main script does not call defineGame`);
    if (doc.materials.some((m) => m.textures) || doc.objects.some((o) => o.svg)) {
      throw new Error("image textures and SVG objects are not supported in a game build yet");
    }
    const scene = JSON.stringify(compileScene(doc, { aspect: 16 / 9, outputAspect: 16 / 9, library: emptyLibrary() }));
    for (const [name, check] of [
      ["needs-authoring", "needsAuthoring"],
      ["needs-outdoor", "needsOutdoor"],
      ["needs-physics", "needsPhysics"],
      ["needs-print", "needsPrint"],
    ]) {
      const needs = (await load(`/@fs${core}/${name}.ts`))[check];
      if (needs(scene)) throw new Error(`the scene needs a larger renderer (${check}); keep to what the lean player draws`);
    }
    return { doc, scene };
  } finally {
    await server.close();
  }
}

const { doc, scene } = await compileProject();
for (const script of doc.scripts) writeFileSync(join(stage, "project", script.name), script.source);

const entry = relative(stage, join(studio, "src/game-web/main.ts"));
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
writeFileSync(
  join(stage, "index.html"),
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${escape(doc.name)}</title>
    <link rel="icon" href="data:," />
  </head>
  <body>
    <main><canvas id="stage"></canvas><div id="overlay"></div></main>
    <nav id="bar" aria-label="Game"></nav>
    <p id="status" role="status">Loading…</p>
    <script type="module" src="${entry}"></script>
  </body>
</html>
`,
);

/** Files a WebGPU browser fetches: the static graph plus the engine glue and wasm it loads. */
const downloads = new Set();
const fallback = new Set();

function gamePlugin() {
  return {
    name: "motion-game",
    resolveId(source) {
      if (source === "virtual:game") return join(stage, "project", doc.main_script);
      if (source === "virtual:game-scene") return "\0virtual:game-scene";
      return null;
    },
    load(source) {
      if (source !== "\0virtual:game-scene") return null;
      return `export default ${JSON.stringify(scene)};\nexport const title = ${JSON.stringify(doc.name)};`;
    },
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((f) => f.type === "chunk");
      const byName = new Map(chunks.map((c) => [c.fileName, c]));
      const isFallback = (chunk) => chunk.moduleIds.some((m) => /[\\/]wasm[\\/]webgl[\\/]/.test(m));
      const visit = (name) => {
        const chunk = byName.get(name);
        if (!chunk || downloads.has(name)) return;
        if (isFallback(chunk)) return void fallback.add(name);
        downloads.add(name);
        for (const css of chunk.viteMetadata?.importedCss ?? []) downloads.add(css);
        [...chunk.imports, ...chunk.dynamicImports].forEach(visit);
      };
      chunks.filter((c) => c.isEntry).forEach((c) => visit(c.fileName));
      for (const asset of Object.values(bundle)) {
        if (asset.type !== "asset" || !asset.fileName.endsWith(".wasm")) continue;
        const from = (asset.originalFileNames ?? []).join(" ");
        if (/wasm[\\/](webgpu|live)[\\/]/.test(from)) downloads.add(asset.fileName);
        else fallback.add(asset.fileName);
      }
      downloads.add("index.html");
    },
  };
}

await build({
  configFile: false,
  root: stage,
  base: "./",
  publicDir: false,
  logLevel: "warn",
  cacheDir: join(stage, "vite"),
  plugins: [onlyBundles(["webgpu", "webgl", "live"]), gamePlugin()],
  build: { target: "es2022", outDir: out, emptyOutDir: true, assetsInlineLimit: 0, sourcemap: false, modulePreload: { polyfill: false } },
});

const total = (names) => {
  const sum = { raw: 0, gzip: 0, brotli: 0 };
  for (const name of names) {
    const bytes = readFileSync(join(out, name));
    sum.raw += bytes.length;
    sum.gzip += gzipSync(bytes, { level: 9 }).length;
    sum.brotli += brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
  }
  return { ...sum, files: [...names].sort() };
};
const size = { project: id, webgpu: total(downloads), webgl2Fallback: total(fallback) };
if (!size.webgpu.files.some((f) => f.endsWith(".wasm"))) throw new Error("no engine wasm was found in the build");
writeFileSync(join(out, "size.json"), JSON.stringify(size, null, 2) + "\n");
console.log(`built ${relative(process.cwd(), out) || "."}`);
for (const name of size.webgpu.files) {
  console.log(`  ${name}  ${(total([name]).brotli / 1000).toFixed(1)} kB brotli`);
}
console.log(`WebGPU download: ${(size.webgpu.brotli / 1000).toFixed(1)} kB brotli, ${(size.webgpu.gzip / 1000).toFixed(1)} kB gzip`);
console.log(`WebGL 2 fallback adds: ${(size.webgl2Fallback.brotli / 1000).toFixed(1)} kB brotli`);
