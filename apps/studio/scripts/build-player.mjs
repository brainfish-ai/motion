#!/usr/bin/env node
// Builds the web player every published game runs on: the renderer (WebGPU with
// a WebGL 2 fallback), live physics and the game kit. It holds no game: it loads
// scene.json, entities.json and game.js from beside the page, so Publish can put
// a build together in the browser without compiling anything.
//
//   node scripts/build-player.mjs [--out dir] [--optional]
//
// --optional skips with a message, instead of failing, when the engine's
// WebAssembly has not been built.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build } from "vite";
import { onlyBundles } from "../vite-bundles.ts";

const studio = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(studio, "../..");
const BUNDLES = ["webgpu", "webgl", "live"];
const NOTICES = "THIRD_PARTY_NOTICES.txt";

const missingWasm = () => BUNDLES.filter((name) => !existsSync(join(repo, "packages/core/wasm", name, "motion_sdk_bg.wasm")));

const gzip = (b) => gzipSync(b, { level: 9 }).length;
const brotli = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const measure = (path, source) => {
  const body = Buffer.from(source);
  return { path, bytes: body.length, gzip: gzip(body), brotli: brotli(body) };
};

/** The crates compiled into the shipped WebAssembly, with their licence texts. */
function crateNotices() {
  const cargo = (args) => execFileSync("cargo", args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  const offline = (args) => {
    try {
      return cargo([...args, "--offline"]);
    } catch {
      return cargo(args);
    }
  };
  const tree = (pkg, features) =>
    offline([
      "tree", "-p", pkg, "--target", "wasm32-unknown-unknown", "-e", "normal,no-proc-macro",
      "--prefix", "none", "--format", "{p}", "--no-default-features", "--locked",
      ...(features ? ["--features", features] : []),
    ]);
  const used = new Set(
    [tree("motion-sdk-wasm", "webgpu"), tree("motion-sdk-wasm", "webgl,authoring,svg,stylise,shader-graph,ao"), tree("motion-sdk-live-wasm")]
      .join("\n")
      .split("\n")
      .map((line) => /^(\S+) v(\S+)/.exec(line))
      .filter(Boolean)
      .map(([, name, version]) => `${name} ${version}`),
  );
  const metadata = JSON.parse(offline(["metadata", "--format-version", "1", "--locked", "--filter-platform", "wasm32-unknown-unknown"]));
  const members = new Set(metadata.workspace_members);
  const crates = metadata.packages
    .filter((p) => !members.has(p.id) && used.has(`${p.name} ${p.version}`))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const texts = new Map();
  const lines = crates.map((p) => {
    const dir = dirname(p.manifest_path);
    for (const file of readdirSync(dir).filter((f) => /^(LICEN[CS]E|COPYING|NOTICE)/i.test(f)).sort()) {
      let text;
      try {
        text = readFileSync(join(dir, file), "utf8").trim();
      } catch {
        continue;
      }
      const key = text.replace(/\s+/g, " ");
      if (!texts.has(key)) texts.set(key, { text, crates: [] });
      texts.get(key).crates.push(p.name);
    }
    return `${p.name} ${p.version}: ${p.license ?? "see licence text"}${p.repository ? ` (${p.repository})` : ""}`;
  });
  const full = [...texts.values()].map(({ text, crates }) => `---\nApplies to: ${[...new Set(crates)].join(", ")}\n\n${text}`);
  return { count: crates.length, text: `${lines.join("\n")}\n\n${full.join("\n\n")}` };
}

function notices() {
  const own = `Motion SDK (the renderer, physics and game kit of this build)
Licensed MIT OR Apache-2.0. Used here under the MIT License:

${readFileSync(join(repo, "LICENSE-MIT"), "utf8").trim()}
`;
  try {
    const crates = crateNotices();
    return { text: `${own}\nLibraries compiled into the WebAssembly:\n\n${crates.text}\n`, packages: crates.count, complete: crates.count > 0 };
  } catch (error) {
    console.warn(`build-player: library notices not collected (${String(error.message ?? error).split("\n")[0]})`);
    return { text: own, packages: 0, complete: false };
  }
}

export async function buildPlayer(outDir) {
  const missing = missingWasm();
  if (missing.length) {
    throw new Error(`the engine's WebAssembly is not built (${missing.join(", ")}); run scripts/build-wasm.sh ${BUNDLES.join(" ")}`);
  }
  const files = [];
  let entry = "";
  const css = new Set();
  const record = {
    name: "motion-player-manifest",
    // Measured from disk: later plugins still edit the code after generateBundle.
    writeBundle({ dir }, bundle) {
      const items = Object.values(bundle);
      const reach = new Set();
      const walk = (file) => {
        const item = bundle[file];
        if (!item || reach.has(file)) return;
        reach.add(file);
        if (item.type !== "chunk") return;
        for (const next of [...item.imports, ...item.dynamicImports]) walk(next);
        for (const style of item.viteMetadata?.importedCss ?? []) {
          reach.add(style);
          css.add(style);
        }
      };
      const start = items.find((item) => item.type === "chunk" && item.isEntry);
      entry = start.fileName;
      walk(entry);
      for (const item of items) {
        const sources = item.type === "chunk" ? item.moduleIds : (item.originalFileNames ?? []);
        const from = (pattern) => sources.some((s) => pattern.test(s));
        let group = reach.has(item.fileName) ? "webgpu" : "extra";
        if (item.type === "chunk" && from(/wasm[\\/]webgl[\\/]/)) group = "webgl2";
        if (item.type === "asset" && item.fileName.endsWith(".wasm")) group = from(/wasm[\\/](webgpu|live)[\\/]/) ? "webgpu" : "webgl2";
        const part = from(/wasm[\\/](webgpu|webgl)[\\/]/) ? "engine" : from(/wasm[\\/]live[\\/]/) ? "physics" : "kit";
        files.push({ ...measure(item.fileName, readFileSync(join(dir, item.fileName))), group, part });
      }
    },
  };

  await build({
    root: studio,
    configFile: false,
    base: "./",
    publicDir: false,
    logLevel: "warn",
    plugins: [onlyBundles(BUNDLES), record],
    build: {
      outDir: resolve(outDir),
      emptyOutDir: true,
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      chunkSizeWarningLimit: 4000,
      rollupOptions: { input: join(studio, "src/game-web/main.ts"), output: { entryFileNames: "assets/player-[hash].js" } },
    },
  });
  if (!files.some((f) => f.group === "webgpu" && f.path.endsWith(".wasm"))) throw new Error("no .wasm files in the player");

  const found = notices();
  writeFileSync(join(outDir, NOTICES), found.text);
  files.push({ ...measure(NOTICES, found.text), group: "extra", part: "notices" });
  files.sort((a, b) => a.path.localeCompare(b.path));
  const manifest = { format: 1, entry, css: [...css].sort(), notices: { path: NOTICES, packages: found.packages, complete: found.complete }, files };
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--out");
  const out = at < 0 ? join(studio, "public/player") : resolve(args[at + 1]);
  if (args.includes("--optional") && missingWasm().length) {
    console.warn(`build-player: skipped, the engine's WebAssembly is not built (${missingWasm().join(", ")})`);
    // A player left over from other sources would be worse than none.
    rmSync(out, { recursive: true, force: true });
  } else {
    const manifest = await buildPlayer(out);
    const total = manifest.files.filter((f) => f.group === "webgpu").reduce((sum, f) => sum + f.brotli, 0);
    console.log(`player: ${(total / 1000).toFixed(0)} kB brotli with WebGPU, ${manifest.notices.packages} libraries in the notices, in ${out}`);
  }
}
