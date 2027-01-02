#!/usr/bin/env node
// Build a seeded game project into a static web page: the web player, plus the
// project's scene (compiled by Studio's own compiler), entities and scripts.
// Publish assembles the same files in the browser.
//
//   node scripts/build-game.mjs [project] [--out dir]
//
// Needs Node 22.18+ and the webgpu, webgl and live bundles
// (scripts/build-wasm.sh webgpu webgl live). Writes size.json next to the page:
// what a WebGPU browser downloads, each file compressed on its own as a server
// would send it. The WebGL 2 fallback is only fetched without WebGPU.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { createServer, transformWithEsbuild } from "vite";

import { buildPlayer } from "./build-player.mjs";

const studio = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const outFlag = args.indexOf("--out");
const out = resolve(outFlag >= 0 ? args.splice(outFlag, 2)[1] : join(studio, "dist-game"));
const id = args[0] ?? "street-tennis";

/** The project's files, through the same code Studio runs. */
async function projectFiles(player) {
  const server = await createServer({
    configFile: false,
    root: studio,
    logLevel: "error",
    cacheDir: join(studio, "node_modules/.cache/game-build"),
    appType: "custom",
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const load = (path) => server.ssrLoadModule(path);
    const { loadSeed } = await load("/src/engine/seeds.ts");
    const { compileScene, emptyLibrary } = await load("/src/viewport3d/compile.ts");
    const { isGame } = await load("/src/play/scripts.ts");
    const { rendererProblems } = await load("/src/publish/compat.ts");
    const { projectFiles } = await load("/src/publish/project-files.ts");
    const seed = loadSeed(id);
    if (!seed) throw new Error(`there is no seeded project "${id}"`);
    const doc = seed.document;
    if (!isGame(doc)) throw new Error(`"${id}" is not a game: its main script does not call defineGame`);
    if (doc.materials.some((m) => m.textures) || doc.objects.some((o) => o.svg)) {
      throw new Error("image textures and SVG objects need a browser to prepare; publish this project from Studio");
    }
    const scene = compileScene(doc, { aspect: 16 / 9, outputAspect: 16 / 9, library: emptyLibrary() });
    const problems = rendererProblems(doc, JSON.stringify(scene));
    if (problems.length) throw new Error(problems.join(" "));
    return projectFiles(doc, scene, player);
  } finally {
    await server.close();
  }
}

const player = await buildPlayer(out);
rmSync(join(out, "manifest.json"));
const files = await projectFiles(player);
files["game.js"] = (await transformWithEsbuild(files["game.js"], "game.js", { minify: true, format: "esm", sourcemap: false })).code;
for (const [name, contents] of Object.entries(files)) writeFileSync(join(out, name), contents);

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
const group = (name) => player.files.filter((f) => f.group === name).map((f) => f.path);
const size = { project: id, webgpu: total([...group("webgpu"), ...Object.keys(files)]), webgl2Fallback: total(group("webgl2")) };
writeFileSync(join(out, "size.json"), JSON.stringify(size, null, 2) + "\n");
console.log(`built ${relative(process.cwd(), out) || "."}`);
for (const name of size.webgpu.files) {
  console.log(`  ${name}  ${(total([name]).brotli / 1000).toFixed(1)} kB brotli`);
}
console.log(`WebGPU download: ${(size.webgpu.brotli / 1000).toFixed(1)} kB brotli, ${(size.webgpu.gzip / 1000).toFixed(1)} kB gzip`);
console.log(`WebGL 2 fallback adds: ${(size.webgl2Fallback.brotli / 1000).toFixed(1)} kB brotli`);
