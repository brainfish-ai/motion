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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build, createServer, transformWithEsbuild } from "vite";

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
    return { files: projectFiles(doc, scene, player), doc };
  } finally {
    await server.close();
  }
}

/**
 * The scripts bundled and minified into one module with the same contract as
 * `gameModule`: smaller than the module-per-script form Studio publishes.
 */
async function bundleGame(scripts, main) {
  const dir = mkdtempSync(join(tmpdir(), "studio-game-"));
  try {
    for (const { name, source } of scripts) writeFileSync(join(dir, name), source);
    const built = await build({
      configFile: false,
      root: dir,
      logLevel: "error",
      build: {
        write: false,
        minify: false,
        target: "es2022",
        lib: { entry: join(dir, main), formats: ["cjs"] },
        rollupOptions: { external: (id) => !/^[./\0]/.test(id), output: { exports: "named" } },
      },
    });
    const code = [built].flat()[0].output[0].code;
    const wrapped = `export default function (require) {
const module = { exports: {} };
const exports = module.exports;
${code}
return module.exports.default;
}
`;
    return (await transformWithEsbuild(wrapped, "game.js", { minify: true, format: "esm", sourcemap: false })).code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const player = await buildPlayer(out);
rmSync(join(out, "manifest.json"));
const { files, doc } = await projectFiles(player);
files["game.js"] = await bundleGame(doc.scripts, doc.main_script);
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
